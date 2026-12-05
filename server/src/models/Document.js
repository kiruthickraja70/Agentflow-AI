const mongoose = require('mongoose');

const documentSectionSchema = new mongoose.Schema(
  {
    sectionIndex: { type: Number, required: true },
    pageNumber: Number,
    slideNumber: Number,
    sheetName: String,
    heading: String,
    text: { type: String, required: true },
  },
  { _id: false }
);

const documentSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    originalName: {
      type: String,
      required: true,
      trim: true,
    },
    storedName: {
      type: String,
      required: true,
    },
    storagePath: {
      type: String,
      required: true,
    },
    fileFormat: {
      type: String,
      enum: ['pdf', 'docx', 'txt', 'csv', 'xlsx', 'pptx'],
      required: true,
    },
    mimeType: {
      type: String,
      required: true,
    },
    sizeBytes: {
      type: Number,
      required: true,
    },
    sha256Hash: {
      type: String,
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: ['uploaded', 'processing', 'completed', 'failed'],
      default: 'uploaded',
      index: true,
    },
    pageCount: Number,
    sectionCount: {
      type: Number,
      default: 0,
    },
    wordCount: {
      type: Number,
      default: 0,
    },
    totalCharacters: {
      type: Number,
      default: 0,
    },
    sections: [documentSectionSchema],
    extractedText: {
      type: String,
      default: '',
    },
    sourceMetadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    errorMessage: String,
    indexingStatus: {
      type: String,
      enum: ['pending', 'processing', 'indexed', 'failed'],
      default: 'pending',
      index: true,
    },
    chunkCount: {
      type: Number,
      default: 0,
    },
    embeddingModel: String,
    vectorDimensions: Number,
    qdrantCollection: String,
    indexedAt: Date,
    indexingError: String,
  },
  {
    timestamps: true,
  }
);

documentSchema.index({ userId: 1, createdAt: -1 });
documentSchema.index({ userId: 1, status: 1 });
documentSchema.index({ userId: 1, indexingStatus: 1 });

module.exports = mongoose.model('Document', documentSchema);
