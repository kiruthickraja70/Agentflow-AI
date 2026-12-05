const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Document = require('../models/Document');
const DocumentChat = require('../models/DocumentChat');
const aiGateway = require('./aiGatewayService');
const { UPLOAD_ROOT } = require('../middleware/uploadMiddleware');

class DocumentService {
  async uploadAndExtract({ userId, file }) {
    if (!file) {
      const err = new Error('No file uploaded');
      err.statusCode = 400;
      throw err;
    }

    const rawBytes = fs.readFileSync(file.path);
    const sha256Hash = crypto.createHash('sha256').update(rawBytes).digest('hex');
    const fileFormat = path.extname(file.originalname).toLowerCase().replace('.', '');
    const relativePath = path.relative(UPLOAD_ROOT, file.path);

    // Handle duplicate upload safely for the same user
    const existingDoc = await Document.findOne({
      userId,
      sha256Hash,
      status: 'completed',
    });

    if (existingDoc) {
      if (fs.existsSync(file.path)) {
        fs.unlinkSync(file.path);
      }
      if (existingDoc.indexingStatus !== 'indexed') {
        await this._indexDocument(existingDoc);
      }
      existingDoc._isDuplicate = true;
      return existingDoc;
    }

    const doc = await Document.create({
      userId,
      originalName: file.originalname,
      storedName: file.filename,
      storagePath: relativePath,
      fileFormat,
      mimeType: file.mimetype,
      sizeBytes: file.size,
      sha256Hash,
      status: 'uploaded',
      indexingStatus: 'pending',
    });

    doc.status = 'processing';
    await doc.save();

    try {
      const extracted = await aiGateway.extractDocument({
        filename: file.originalname,
        mimeType: file.mimetype,
        contentBase64: rawBytes.toString('base64'),
      });

      doc.status = 'completed';
      doc.pageCount = extracted.page_count ?? null;
      doc.sectionCount = extracted.section_count || 0;
      doc.wordCount = extracted.word_count || 0;
      doc.totalCharacters = extracted.total_characters || 0;
      doc.extractedText = extracted.full_text || '';
      doc.sections = (extracted.sections || []).map((s) => ({
        sectionIndex: s.section_index,
        pageNumber: s.page_number ?? null,
        slideNumber: s.slide_number ?? null,
        sheetName: s.sheet_name ?? null,
        heading: s.heading ?? null,
        text: s.text,
      }));
      doc.sourceMetadata = extracted.metadata || {};
      await doc.save();

      // Trigger Phase 4.2 chunking, embedding, and Qdrant indexing
      await this._indexDocument(doc);
    } catch (extractErr) {
      doc.status = 'failed';
      doc.indexingStatus = 'failed';
      doc.errorMessage = extractErr.message;
      await doc.save();
    }

    return doc;
  }

  async _indexDocument(doc) {
    doc.indexingStatus = 'processing';
    doc.indexingError = null;
    await doc.save();

    try {
      const payload = {
        document_id: String(doc._id),
        user_id: String(doc.userId),
        original_filename: doc.originalName,
        file_format: doc.fileFormat,
        sections: (doc.sections || []).map((s) => ({
          section_index: s.sectionIndex,
          page_number: s.pageNumber ?? null,
          slide_number: s.slideNumber ?? null,
          sheet_name: s.sheetName ?? null,
          heading: s.heading ?? null,
          text: s.text,
        })),
        full_text: doc.extractedText || '',
      };

      const indexResult = await aiGateway.indexDocument(payload);
      doc.indexingStatus = 'indexed';
      doc.chunkCount = indexResult.chunk_count || 0;
      doc.embeddingModel = indexResult.embedding_model || null;
      doc.vectorDimensions = indexResult.vector_dimensions || null;
      doc.qdrantCollection = indexResult.collection_name || null;
      doc.indexedAt = indexResult.indexed_at ? new Date(indexResult.indexed_at) : new Date();
      doc.indexingError = null;
      await doc.save();
    } catch (indexErr) {
      doc.indexingStatus = 'failed';
      doc.indexingError = indexErr.message;
      await doc.save();
    }

    return doc;
  }

  async reindexDocument(docId, userId) {
    const doc = await Document.findOne({ _id: docId, userId });
    if (!doc) {
      const err = new Error('Document not found or unauthorized access');
      err.statusCode = 404;
      throw err;
    }
    if (doc.status !== 'completed') {
      const err = new Error('Only extracted documents with status "completed" can be indexed');
      err.statusCode = 400;
      throw err;
    }

    await this._indexDocument(doc);
    return doc;
  }

  async searchUserDocuments({ userId, query, topK = 5, documentId = null }) {
    if (!query || !String(query).trim()) {
      const err = new Error('Search query is required');
      err.statusCode = 400;
      throw err;
    }

    if (documentId) {
      const doc = await Document.findOne({ _id: documentId, userId }).select('_id');
      if (!doc) {
        const err = new Error('Document not found or unauthorized access');
        err.statusCode = 404;
        throw err;
      }
    }

    return await aiGateway.searchDocuments({
      user_id: String(userId),
      query: String(query).trim(),
      top_k: Math.min(Math.max(Number(topK) || 5, 1), 20),
      document_id: documentId ? String(documentId) : null,
    });
  }

  async getUserDocuments(userId, filter = {}) {
    return await Document.find({ userId, ...filter })
      .select('-sections -extractedText -storagePath')
      .sort({ createdAt: -1 });
  }

  async getDocumentById(docId, userId) {
    const doc = await Document.findOne({ _id: docId, userId }).select('-storagePath');
    if (!doc) {
      const err = new Error('Document not found or unauthorized access');
      err.statusCode = 404;
      throw err;
    }
    return doc;
  }

  async deleteDocument(docId, userId) {
    const doc = await Document.findOne({ _id: docId, userId });
    if (!doc) {
      const err = new Error('Document not found or unauthorized access');
      err.statusCode = 404;
      throw err;
    }

    // Synchronize vector deletion in Qdrant if indexed or chunks were stored
    if (doc.indexingStatus === 'indexed' || doc.chunkCount > 0) {
      await aiGateway.deleteDocumentVectors({
        document_id: String(doc._id),
        user_id: String(userId),
      });
    }

    // Safely resolve and delete physical file inside UPLOAD_ROOT
    const resolvedPath = path.resolve(UPLOAD_ROOT, doc.storagePath);
    if (resolvedPath.startsWith(UPLOAD_ROOT) && fs.existsSync(resolvedPath)) {
      fs.unlinkSync(resolvedPath);
    }

    await Document.deleteOne({ _id: doc._id, userId });
    return { deletedId: doc._id };
  }

  async askDocuments({ userId, question, documentIds = [], chatId = null, topK = 5 }) {
    const trimmedQuestion = String(question || '').trim();
    if (!trimmedQuestion) {
      const err = new Error('Question is required');
      err.statusCode = 400;
      throw err;
    }

    const mongoose = require('mongoose');
    let targetDocIds = Array.isArray(documentIds) ? documentIds.filter(Boolean).map(String) : [];

    if (targetDocIds.length > 0) {
      for (const id of targetDocIds) {
        if (!mongoose.Types.ObjectId.isValid(id)) {
          const err = new Error(`Invalid document ID: ${id}`);
          err.statusCode = 400;
          throw err;
        }
      }
      const ownedDocs = await Document.find({
        _id: { $in: targetDocIds },
        userId,
      }).select('_id originalName indexingStatus');

      if (ownedDocs.length !== targetDocIds.length) {
        const err = new Error('One or more documents were not found or unauthorized');
        err.statusCode = 404;
        throw err;
      }

      const unindexed = ownedDocs.filter((d) => d.indexingStatus !== 'indexed');
      if (unindexed.length > 0) {
        const err = new Error(
          `Document "${unindexed[0].originalName}" is not indexed yet (status: ${unindexed[0].indexingStatus})`
        );
        err.statusCode = 400;
        throw err;
      }
    } else {
      const allIndexed = await Document.find({
        userId,
        status: 'completed',
        indexingStatus: 'indexed',
      }).select('_id');

      if (allIndexed.length === 0) {
        const err = new Error('No indexed documents available. Upload and index a document first.');
        err.statusCode = 400;
        throw err;
      }
      targetDocIds = allIndexed.map((d) => String(d._id));
    }

    let chat = null;
    if (chatId) {
      if (!mongoose.Types.ObjectId.isValid(chatId)) {
        const err = new Error('Invalid chat ID');
        err.statusCode = 400;
        throw err;
      }
      chat = await DocumentChat.findOne({ _id: chatId, userId });
      if (!chat) {
        const err = new Error('Chat session not found or unauthorized');
        err.statusCode = 404;
        throw err;
      }
    } else {
      chat = new DocumentChat({
        userId,
        documentIds: targetDocIds,
        title: trimmedQuestion.slice(0, 60),
        messages: [],
      });
    }

    const history = (chat.messages || []).slice(-6).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    const ragResponse = await aiGateway.askDocumentsRag({
      user_id: String(userId),
      question: trimmedQuestion,
      document_ids: targetDocIds,
      conversation_history: history,
      top_k: Math.min(Math.max(Number(topK) || 5, 1), 15),
    });

    chat.documentIds = targetDocIds;
    chat.messages.push({
      role: 'user',
      content: trimmedQuestion,
      createdAt: new Date(),
    });
    chat.messages.push({
      role: 'assistant',
      content: ragResponse.answer,
      citations: ragResponse.citations || [],
      insufficientEvidence: Boolean(ragResponse.insufficient_evidence),
      source: ragResponse.source,
      geminiModel: ragResponse.gemini_model,
      llmStatus: ragResponse.llm_status,
      retrievalStats: ragResponse.retrieval_stats || {},
      createdAt: new Date(),
    });

    await chat.save();

    return {
      chatId: chat._id,
      documentIds: targetDocIds,
      ...ragResponse,
      messages: chat.messages,
    };
  }

  async getDocumentChats(userId) {
    return await DocumentChat.find({ userId })
      .select('-messages.citations')
      .sort({ updatedAt: -1 })
      .limit(20);
  }

  async getDocumentChatById(chatId, userId) {
    const mongoose = require('mongoose');
    if (!mongoose.Types.ObjectId.isValid(chatId)) {
      const err = new Error('Invalid chat ID');
      err.statusCode = 400;
      throw err;
    }
    const chat = await DocumentChat.findOne({ _id: chatId, userId });
    if (!chat) {
      const err = new Error('Chat session not found or unauthorized');
      err.statusCode = 404;
      throw err;
    }
    return chat;
  }

  async clearDocumentChat(chatId, userId) {
    const mongoose = require('mongoose');
    if (!mongoose.Types.ObjectId.isValid(chatId)) {
      const err = new Error('Invalid chat ID');
      err.statusCode = 400;
      throw err;
    }
    const deleted = await DocumentChat.findOneAndDelete({ _id: chatId, userId });
    if (!deleted) {
      const err = new Error('Chat session not found or unauthorized');
      err.statusCode = 404;
      throw err;
    }
    return { deletedChatId: deleted._id };
  }
}

module.exports = new DocumentService();
