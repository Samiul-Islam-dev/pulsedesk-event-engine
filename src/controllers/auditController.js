import AuditLog, { AUDIT_ACTIONS } from '../models/AuditLog.js';
import { AppError, asyncHandler } from '../utils/http.js';
import { getPagination } from '../utils/pagination.js';

export const listAuditLogs = asyncHandler(async (req, res) => {
  const { action, event } = req.query;
  const filter = {};

  if (action !== undefined) {
    if (!AUDIT_ACTIONS.includes(action)) {
      throw new AppError(`action must be one of: ${AUDIT_ACTIONS.join(', ')}`, 400);
    }
    filter.action = action;
  }
  if (event !== undefined) filter.event = String(event);

  const { page, limit, skip } = getPagination(req.query);
  const [logs, total] = await Promise.all([
    AuditLog.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit),
    AuditLog.countDocuments(filter)
  ]);

  res.json({ page, limit, total, logs });
});
