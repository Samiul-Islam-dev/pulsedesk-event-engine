import mongoose from 'mongoose';

const deadLetterSchema = new mongoose.Schema(
  {
    event: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true, index: true },
    idempotencyKey: { type: String, required: true },
    type: { type: String, required: true },
    source: { type: String },
    payload: { type: mongoose.Schema.Types.Mixed, default: {} },
    attempts: { type: Number, required: true },
    lastError: { type: String },
    status: { type: String, enum: ['dead', 'replayed'], default: 'dead' },
    failedAt: { type: Date, default: Date.now },
    replayedAt: { type: Date }
  },
  { versionKey: false, minimize: false }
);

deadLetterSchema.index({ status: 1, failedAt: -1 });

export default mongoose.model('DeadLetterEvent', deadLetterSchema, 'dead_letter_events');
