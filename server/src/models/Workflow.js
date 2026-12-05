const mongoose = require('mongoose');

const workflowStepSchema = new mongoose.Schema(
  {
    stepNumber: { type: Number, required: true },
    name: { type: String, required: true, trim: true },
    agent: { type: String, required: true },
    action: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
    dependsOn: [{ type: Number }],
    condition: {
      enabled: { type: Boolean, default: false },
      field: { type: String, default: 'status' },
      operator: {
        type: String,
        enum: ['equals', 'not_equals', 'contains', 'exists'],
        default: 'equals',
      },
      value: { type: String, default: '' },
    },
    requiresApproval: { type: Boolean, default: false },
    approvalReason: { type: String, default: '' },
    retryPolicy: {
      maxRetries: { type: Number, default: 2, min: 0, max: 5 },
      backoffSeconds: { type: Number, default: 2, min: 1, max: 30 },
    },
    toolName: { type: String, default: null },
    toolParams: { type: mongoose.Schema.Types.Mixed, default: null },
  },
  { _id: false }
);

const workflowSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 160,
    },
    description: {
      type: String,
      default: '',
      trim: true,
    },
    category: {
      type: String,
      enum: ['general', 'it_support', 'email_task', 'document_intelligence', 'business_ops', 'career'],
      default: 'general',
    },
    isTemplate: {
      type: Boolean,
      default: false,
    },
    templateKey: {
      type: String,
      default: null,
    },
    status: {
      type: String,
      enum: ['draft', 'active', 'archived'],
      default: 'active',
      index: true,
    },
    steps: [workflowStepSchema],
    runCount: { type: Number, default: 0 },
    successCount: { type: Number, default: 0 },
    failureCount: { type: Number, default: 0 },
    lastRunAt: { type: Date, default: null },
    lastExecutionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Execution',
      default: null,
    },
    executionIds: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Execution',
      },
    ],
  },
  {
    timestamps: true,
  }
);

workflowSchema.index({ userId: 1, updatedAt: -1 });

module.exports = mongoose.model('Workflow', workflowSchema);
