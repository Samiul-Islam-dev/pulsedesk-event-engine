import DeadLetterEvent from '../models/DeadLetterEvent.js';
import Event from '../models/Event.js';
import { publish } from '../realtime.js';
import { backoffDelay } from '../utils/backoff.js';
import { processEvent } from './handlers.js';

const positive = (value, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
};

const POLL_MS = positive(process.env.WORKER_POLL_MS, 2000);
const MAX_ATTEMPTS = positive(process.env.WORKER_MAX_ATTEMPTS, 5);
const BASE_DELAY_MS = positive(process.env.WORKER_BASE_DELAY_MS, 2000);
const MAX_DELAY_MS = 60000;
const LOCK_TIMEOUT_MS = 60000;

const claimNext = () => {
  const now = new Date();
  return Event.findOneAndUpdate(
    {
      $or: [
        { status: { $in: ['pending', 'retrying'] }, nextAttemptAt: { $lte: now } },
        { status: 'processing', lockedAt: { $lt: new Date(now.getTime() - LOCK_TIMEOUT_MS) } }
      ]
    },
    { $set: { status: 'processing', lockedAt: now }, $inc: { attempts: 1 } },
    { sort: { nextAttemptAt: 1 }, new: true }
  );
};

const handleFailure = async (event, error) => {
  const message = String(error.message || 'Unknown error').slice(0, 500);

  if (event.attempts >= MAX_ATTEMPTS) {
    const entry = await DeadLetterEvent.create({
      event: event._id,
      idempotencyKey: event.idempotencyKey,
      type: event.type,
      source: event.source,
      payload: event.payload,
      attempts: event.attempts,
      lastError: message
    });
    const dead = await Event.findByIdAndUpdate(
      event._id,
      { $set: { status: 'dead', lastError: message }, $unset: { lockedAt: 1 } },
      { new: true }
    );
    publish('event:upsert', dead);
    publish('dlq:upsert', entry);
    console.warn(`Event ${event._id} moved to dead letter queue after ${event.attempts} attempts`);
    return;
  }

  const delay = backoffDelay(event.attempts, BASE_DELAY_MS, MAX_DELAY_MS);
  const retrying = await Event.findByIdAndUpdate(
    event._id,
    {
      $set: { status: 'retrying', lastError: message, nextAttemptAt: new Date(Date.now() + delay) },
      $unset: { lockedAt: 1 }
    },
    { new: true }
  );
  publish('event:upsert', retrying);
};

const processOne = async (event) => {
  publish('event:upsert', event);
  try {
    await processEvent(event);
  } catch (error) {
    await handleFailure(event, error);
    return;
  }

  const done = await Event.findByIdAndUpdate(
    event._id,
    { $set: { status: 'processed', processedAt: new Date(), lastError: null }, $unset: { lockedAt: 1 } },
    { new: true }
  );
  publish('event:upsert', done);
};

export const startWorker = () => {
  let stopped = false;
  let timer = null;
  let active = Promise.resolve();

  const drain = async () => {
    try {
      while (!stopped) {
        const event = await claimNext();
        if (!event) break;
        await processOne(event);
      }
    } catch (error) {
      console.error(`Worker error: ${error.message}`);
    }
  };

  const schedule = () => {
    if (stopped) return;
    timer = setTimeout(() => {
      active = drain().finally(schedule);
    }, POLL_MS);
  };

  active = drain().finally(schedule);
  console.log('Worker started');

  return {
    stop: async () => {
      stopped = true;
      clearTimeout(timer);
      await active;
    }
  };
};
