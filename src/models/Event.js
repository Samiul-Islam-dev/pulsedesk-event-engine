import mongoose from 'mongoose';

export const EVENT_STATUSES = ['pending', 'processing', 'retrying', 'processed', 'dead'];

const eventSchema = new mongoose.Schema(
  {
    idempotencyKey: { type: String, required: true, unique: true, maxlength: 128 },
    requestHash: { type: String, required: true, select: false },
    type: { type: String, required: true, trim: true, maxlength: 100 },
    source: { type: String, trim: true, maxlength: 100, default: 'unknown' },
    payload: { type: mongoose.Schema.Types.Mixed, default: {} },
    occurredAt: { type: Date, default: Date.now },
    status: { type: String, enum: EVENT_STATUSES, default: 'pending' },
    attempts: { type: Number, default: 0 },
    nextAttemptAt: { type: Date, default: Date.now },
    replayCount: { type: Number, default: 0 },
    lastError: { type: String },
    lockedAt: { type: Date },
    processedAt: { type: Date }
  },
  {
    timestamps: { createdAt: 'receivedAt', updatedAt: false },
    minimize: false,
    toJSON: {
      versionKey: false,
      transform: (doc, ret) => {
        delete ret.requestHash;
        delete ret.lockedAt;
        return ret;
      }
    }
  }
);

eventSchema.index({ receivedAt: -1 });
eventSchema.index({ type: 1, receivedAt: -1 });
eventSchema.index({ status: 1, nextAttemptAt: 1 });

export default mongoose.model('Event', eventSchema);
