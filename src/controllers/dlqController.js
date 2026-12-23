import DeadLetterEvent from '../models/DeadLetterEvent.js';
import Event from '../models/Event.js';
import { recordAudit } from '../services/audit.js';
import { publish } from '../realtime.js';
import { AppError, asyncHandler } from '../utils/http.js';
import { getPagination } from '../utils/pagination.js';

const LIST_FILTERS = ['dead', 'replayed', 'all'];

export const listDeadLetters = asyncHandler(async (req, res) => {
  const status = req.query.status === undefined ? 'dead' : String(req.query.status);
  if (!LIST_FILTERS.includes(status)) {
    throw new AppError(`status must be one of: ${LIST_FILTERS.join(', ')}`, 400);
  }

  const filter = status === 'all' ? {} : { status };
  const { page, limit, skip } = getPagination(req.query);
  const [entries, total] = await Promise.all([
    DeadLetterEvent.find(filter).sort({ failedAt: -1, _id: -1 }).skip(skip).limit(limit),
    DeadLetterEvent.countDocuments(filter)
  ]);

  res.json({ page, limit, total, entries });
});

export const replayDeadLetter = asyncHandler(async (req, res) => {
  const entry = await DeadLetterEvent.findOneAndUpdate(
    { _id: req.params.id, status: 'dead' },
    { $set: { status: 'replayed', replayedAt: new Date() } },
    { new: true }
  );

  if (!entry) {
    const exists = await DeadLetterEvent.exists({ _id: req.params.id });
    throw exists
      ? new AppError('Dead letter entry was already replayed', 409)
      : new AppError('Dead letter entry not found', 404);
  }

  const event = await Event.findOneAndUpdate(
    { _id: entry.event, status: 'dead' },
    {
      $set: { status: 'pending', attempts: 0, nextAttemptAt: new Date(), lastError: null },
      $unset: { lockedAt: 1 },
      $inc: { replayCount: 1 }
    },
    { new: true }
  );

  if (!event) {
    await DeadLetterEvent.updateOne(
      { _id: entry._id },
      { $set: { status: 'dead' }, $unset: { replayedAt: 1 } }
    );
    throw new AppError('Original event is no longer in a dead state', 409);
  }

  await recordAudit('dlq_replay', event, req);
  publish('event:upsert', event);
  publish('dlq:upsert', entry);
  res.status(202).json({ entry, event });
});
