const mongoose = require('mongoose');

const citationSchema = new mongoose.Schema(
  {
    citation_index: Number,
    document_id: String,
    original_filename: String,
    file_format: String,
    page_number: Number,
    slide_number: Number,
    sheet_name: String,
    heading: String,
    section_index: Number,
    chunk_index: Number,
    snippet: String,
    score: Number,
    vector_score: Number,
    bm25_score: Number,
  },
  { _id: false }
);

const chatMessageSchema = new mongoose.Schema(
  {
    role: {
      type: String,
      enum: ['user', 'assistant'],
      required: true,
    },
    content: {
      type: String,
      required: true,
    },
    citations: [citationSchema],
    insufficientEvidence: {
      type: Boolean,
      default: false,
    },
    source: String,
    geminiModel: String,
    llmStatus: String,
    retrievalStats: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
  },
  { _id: false }
);

const documentChatSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    documentIds: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Document',
      },
    ],
    title: {
      type: String,
      default: 'Document Q&A Session',
      trim: true,
    },
    messages: [chatMessageSchema],
  },
  {
    timestamps: true,
  }
);

documentChatSchema.index({ userId: 1, updatedAt: -1 });

module.exports = mongoose.model('DocumentChat', documentChatSchema);
