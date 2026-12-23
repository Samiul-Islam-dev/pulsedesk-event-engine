import AuditLog from '../models/AuditLog.js';
import { publish } from '../realtime.js';

export const recordAudit = async (action, event, req) => {
  const log = await AuditLog.create({
    action,
    event: event._id,
    idempotencyKey: event.idempotencyKey,
    ip: req.ip,
    userAgent: (req.get('user-agent') || '').slice(0, 300)
  });
  publish('audit:new', log);
  return log;
};
