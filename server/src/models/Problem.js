const mongoose = require('mongoose');

const problemSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
    },
    description: {
      type: String,
      required: true,
    },
    category: {
      type: String,
      enum: ['general', 'it_support', 'email_task', 'document_intelligence', 'business_ops', 'career'],
      default: 'general',
      index: true,
    },
    status: {
      type: String,
      enum: ['submitted', 'analyzing', 'planned', 'executing', 'completed', 'failed', 'paused'],
      default: 'submitted',
      index: true,
    },
    priority: {
      type: String,
      enum: ['low', 'medium', 'high', 'urgent'],
      default: 'medium',
    },
    selectedAgents: [
      {
        type: String,
      },
    ],
    executionPlanId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ExecutionPlan',
    },
    attachments: [
      {
        filename: String,
        path: String,
        mimeType: String,
        size: Number,
      },
    ],
    finalReport: {
      summary: String,
      actionsCompleted: [String],
      actionsFailed: [String],
      generatedAt: Date,
    },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model('Problem', problemSchema);
