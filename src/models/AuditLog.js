import mongoose from 'mongoose';

export const AUDIT_ACTIONS = ['ingest', 'replay', 'dlq_replay'];

const immutable = { type: String, immutable: true };

const auditLogSchema = new mongoose.Schema(
  {
    action: { ...immutable, enum: AUDIT_ACTIONS, required: true },
    event: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true, immutable: true },
    idempotencyKey: { ...immutable, required: true },
    ip: immutable,
    userAgent: immutable
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false }
);

const reject = function reject(next) {
  next(new Error('AuditLog entries are immutable'));
};

auditLogSchema.pre(
  [
    'updateOne',
    'updateMany',
    'replaceOne',
    'findOneAndUpdate',
    'findOneAndReplace',
    'findOneAndDelete',
    'deleteOne',
    'deleteMany'
  ],
  reject
);
auditLogSchema.pre('deleteOne', { document: true, query: false }, reject);
auditLogSchema.pre('save', function blockUpdates(next) {
  if (!this.isNew) return reject(next);
  next();
});

auditLogSchema.index({ event: 1, createdAt: -1 });
auditLogSchema.index({ action: 1, createdAt: -1 });

export default mongoose.model('AuditLog', auditLogSchema);
