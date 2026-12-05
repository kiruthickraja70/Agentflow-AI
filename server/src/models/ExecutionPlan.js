const mongoose = require('mongoose');

const executionStepSchema = new mongoose.Schema(
  {
    stepNumber: {
      type: Number,
      required: true,
    },
    agent: {
      type: String,
      required: true,
    },
    action: {
      type: String,
      required: true,
    },
    description: {
      type: String,
      required: true,
    },
    dependsOn: [
      {
        type: Number,
      },
    ],
    requiresApproval: {
      type: Boolean,
      default: false,
    },
    approvalReason: {
      type: String,
    },
    toolName: {
      type: String,
    },
    toolParams: {
      type: mongoose.Schema.Types.Mixed,
    },
    status: {
      type: String,
      enum: ['pending', 'approved', 'running', 'completed', 'failed', 'skipped'],
      default: 'pending',
    },
  },
  { _id: false }
);

const executionPlanSchema = new mongoose.Schema(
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
      type: String,
      required: true,
    },
    selectedAgents: [
      {
        type: String,
      },
    ],
    steps: [executionStepSchema],
    estimatedDurationSeconds: {
      type: Number,
      default: 30,
    },
    requiresHumanApproval: {
      type: Boolean,
      default: false,
    },
    approvalSummary: {
      type: String,
    },
    isApproved: {
      type: Boolean,
      default: false,
    },
    approvedAt: {
      type: Date,
    },
    status: {
      type: String,
      enum: ['draft', 'approved', 'executing', 'completed', 'rejected'],
      default: 'draft',
      index: true,
    },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model('ExecutionPlan', executionPlanSchema);
