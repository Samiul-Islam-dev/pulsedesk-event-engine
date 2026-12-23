import Event, { EVENT_STATUSES } from '../models/Event.js';
import { recordAudit } from '../services/audit.js';
import { publish } from '../realtime.js';
import { AppError, asyncHandler } from '../utils/http.js';
import { hashBody } from '../utils/hash.js';
import { getPagination } from '../utils/pagination.js';

const KEY_PATTERN = /^[\w.:-]{1,128}$/;
const TYPE_PATTERN = /^[\w.:-]{1,100}$/;

const isDuplicateKey = (error) => error.code === 11000 && Boolean(error.keyPattern?.idempotencyKey);

const parseEvent = (body) => {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError('Request body must be a JSON object', 400);
  }

  const errors = [];
  const data = {};

  const type = typeof body.type === 'string' ? body.type.trim() : '';
  if (!TYPE_PATTERN.test(type)) {
    errors.push('type is required (1-100 characters: letters, numbers, dot, dash, underscore, colon)');
  } else {
    data.type = type;
  }

  if (body.source !== undefined) {
    const source = typeof body.source === 'string' ? body.source.trim() : '';
    if (!source || source.length > 100) errors.push('source must be a non-empty string up to 100 characters');
    else data.source = source;
  }

  if (body.payload !== undefined) {
    if (body.payload === null || typeof body.payload !== 'object' || Array.isArray(body.payload)) {
      errors.push('payload must be a JSON object');
    } else {
      data.payload = body.payload;
    }
  }

  if (body.occurredAt !== undefined) {
    const occurredAt = new Date(body.occurredAt);
    if (typeof body.occurredAt !== 'string' || Number.isNaN(occurredAt.getTime())) {
      errors.push('occurredAt must be an ISO 8601 date string');
    } else {
      data.occurredAt = occurredAt;
    }
  }

  if (errors.length) throw new AppError(errors.join('; '), 400);
  return data;
};

export const createEvent = asyncHandler(async (req, res) => {
  const key = (req.get('Idempotency-Key') || '').trim();
  if (!key) throw new AppError('Idempotency-Key header is required', 400);
  if (!KEY_PATTERN.test(key)) {
    throw new AppError(
      'Idempotency-Key must be 1-128 characters: letters, numbers, dot, dash, underscore, colon',
      400
    );
  }

  const data = parseEvent(req.body);
  const requestHash = hashBody(req.body);

  let created;
  try {
    created = await Event.create({ ...data, idempotencyKey: key, requestHash });
  } catch (error) {
    if (!isDuplicateKey(error)) throw error;
  }

  if (created) {
    await recordAudit('ingest', created, req);
    publish('event:upsert', created);
    return res.status(201).json({ event: created });
  }

  const existing = await Event.findOne({ idempotencyKey: key }).select('+requestHash');
  if (!existing) throw new AppError('Conflicting request, please retry', 409);
  if (existing.requestHash !== requestHash) {
    throw new AppError('Idempotency-Key was already used with a different request body', 422);
  }

  await recordAudit('replay', existing, req);
  res.set('Idempotent-Replayed', 'true').status(200).json({ event: existing });
});

export const listEvents = asyncHandler(async (req, res) => {
  const { type, source, status } = req.query;
  const filter = {};
  if (type !== undefined) filter.type = String(type);
  if (source !== undefined) filter.source = String(source);
  if (status !== undefined) {
    if (!EVENT_STATUSES.includes(status)) {
      throw new AppError(`status must be one of: ${EVENT_STATUSES.join(', ')}`, 400);
    }
    filter.status = status;
  }

  const range = {};
  [['from', '$gte'], ['to', '$lte']].forEach(([name, operator]) => {
    if (req.query[name] === undefined) return;
    const date = new Date(String(req.query[name]));
    if (Number.isNaN(date.getTime())) throw new AppError(`${name} must be a valid date`, 400);
    range[operator] = date;
  });
  if (Object.keys(range).length) filter.receivedAt = range;

  const { page, limit, skip } = getPagination(req.query);
  const [events, total] = await Promise.all([
    Event.find(filter).sort({ receivedAt: -1, _id: -1 }).skip(skip).limit(limit),
    Event.countDocuments(filter)
  ]);

  res.json({ page, limit, total, events });
});
