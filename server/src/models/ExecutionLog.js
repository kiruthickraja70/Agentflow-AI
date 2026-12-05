const mongoose = require('mongoose');

const executionLogSchema = new mongoose.Schema(
  {
    executionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Execution',
      required: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    stepNumber: {
      type: Number,
    },
    agentName: {
      type: String,
      required: true,
    },
    eventType: {
      type: String,
      enum: [
        'EXECUTION_STARTED',
        'STEP_STARTED',
        'TOOL_INVOKING',
        'STEP_COMPLETED',
        'STEP_FAILED',
        'VALIDATION_PASSED',
        'VALIDATION_FAILED',
        'RECOVERY_ATTEMPT',
        'EXECUTION_PAUSED',
        'EXECUTION_RESUMED',
        'EXECUTION_COMPLETED',
        'EXECUTION_FAILED',
        'EXECUTION_CANCELLED',
        'RECOVERY_ON_STARTUP',
        'APPROVAL_REQUIRED',
        'APPROVAL_GRANTED',
        'APPROVAL_REJECTED',
        'APPROVAL_EXPIRED',
        'APPROVAL_INVALID_ATTEMPT',
        'APPROVAL_DUPLICATE_ATTEMPT',
      ],
      required: true,
    },
    message: {
      type: String,
      required: true,
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
    },
    timestamp: {
      type: Date,
      default: Date.now,
      index: true,
    },
  },
  { timestamps: false }
);

executionLogSchema.index({ executionId: 1, timestamp: 1 });

module.exports = mongoose.model('ExecutionLog', executionLogSchema);
