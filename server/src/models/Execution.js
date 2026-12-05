const mongoose = require('mongoose');

const recoveryAttemptSchema = new mongoose.Schema(
  {
    attempt: Number,
    errorCategory: String,
    errorMessage: String,
    backoffSeconds: Number,
    actionTaken: String,
    timestamp: { type: Date, default: Date.now },
  },
  { _id: false }
);

const stepResultSchema = new mongoose.Schema(
  {
    stepNumber: { type: Number, required: true },
    agent: { type: String, required: true },
    action: { type: String, required: true },
    toolName: String,
    toolInput: mongoose.Schema.Types.Mixed,
    toolOutput: mongoose.Schema.Types.Mixed,
    status: {
      type: String,
      enum: ['passed', 'failed', 'waiting_approval', 'skipped'],
      required: true,
    },
    validationStatus: {
      type: String,
      enum: ['PASSED', 'FAILED', 'PENDING'],
      default: 'PENDING',
    },
    validationDefects: [String],
    retryCount: { type: Number, default: 0 },
    recoveryHistory: [recoveryAttemptSchema],
    idempotencyKey: String,
    dryRun: { type: Boolean, default: false },
    errorCategory: String,
    errorMessage: String,
    startedAt: Date,
    completedAt: Date,
    durationMs: Number,
  },
  { _id: false }
);

const toolInvocationSchema = new mongoose.Schema(
  {
    idempotencyKey: { type: String, required: true },
    stepNumber: { type: Number, required: true },
    toolName: { type: String, required: true },
    toolInput: mongoose.Schema.Types.Mixed,
    isStateMutating: { type: Boolean, default: false },
    state: {
      type: String,
      enum: ['prepared', 'invoking', 'succeeded', 'failed', 'outcome_unknown'],
      default: 'prepared',
    },
    cachedOutput: mongoose.Schema.Types.Mixed,
    updatedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const executionSchema = new mongoose.Schema(
  {
    problemId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Problem',
      required: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    planId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ExecutionPlan',
      required: true,
    },
    status: {
      type: String,
      enum: ['pending', 'running', 'waiting_approval', 'paused', 'completed', 'failed', 'cancelled'],
      default: 'pending',
      index: true,
    },
    currentAgent: {
      type: String,
      default: 'Dispatch Agent',
    },
    currentStepIndex: {
      type: Number,
      default: 0,
    },
    totalSteps: {
      type: Number,
      default: 1,
    },
    idempotencyKeys: [{ type: String }],
    approvedStepNumbers: [{ type: Number }],
    toolInvocations: [toolInvocationSchema],
    stepResults: [stepResultSchema],
    activeLock: {
      locked: { type: Boolean, default: false },
      lockedAt: Date,
      lockOwner: String,
    },
    pendingApproval: {
      required: { type: Boolean, default: false },
      status: {
        type: String,
        enum: ['none', 'pending', 'approved', 'rejected', 'expired'],
        default: 'none',
      },
      userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      stepNumber: Number,
      action: String,
      toolName: String,
      toolInput: mongoose.Schema.Types.Mixed, // Immutable bound parameters
      approvalReason: String,
      tokenHash: String, // Store ONLY SHA-256 hash; never raw token
      paramHash: String, // SHA-256 hash of canonical toolInput
      isConsumed: { type: Boolean, default: false },
      expiresAt: Date,
      requestedAt: Date,
      consumedAt: Date,
      rejectedAt: Date,
      rejectionReason: String,
    },
    finalReport: {
      summary: String,
      resolutionStatus: {
        type: String,
        enum: ['resolved', 'partially_resolved', 'failed', 'waiting_approval'],
      },
      completedSteps: [Number],
      failedSteps: [Number],
      waitingApprovalSteps: [Number],
      evidence: [mongoose.Schema.Types.Mixed],
      recoveryHistory: [mongoose.Schema.Types.Mixed],
      generatedAt: Date,
    },
    startedAt: { type: Date, default: Date.now },
    completedAt: Date,
  },
  {
    timestamps: true,
  }
);

executionSchema.index({ userId: 1, status: 1 });
executionSchema.index({ problemId: 1, status: 1 });

module.exports = mongoose.model('Execution', executionSchema);
