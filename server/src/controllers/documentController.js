const fs = require('fs');
const documentService = require('../services/documentService');

const uploadDocument = async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: 'No document file uploaded',
      });
    }
    if (req.file.size === 0) {
      if (req.file.path && fs.existsSync(req.file.path)) {
        fs.unlinkSync(req.file.path);
      }
      return res.status(400).json({
        success: false,
        message: 'Uploaded file is empty',
      });
    }

    const doc = await documentService.uploadAndExtract({
      userId: req.user._id,
      file: req.file,
    });

    const statusCode = doc.status === 'completed' ? (doc._isDuplicate ? 200 : 201) : 202;
    res.status(statusCode).json({
      success: doc.status !== 'failed',
      duplicate: Boolean(doc._isDuplicate),
      data: doc,
      message:
        doc.status === 'completed'
          ? doc._isDuplicate
            ? 'Duplicate document detected; reused existing document record'
            : 'Document uploaded and extracted successfully'
          : `Document uploaded, extraction status: ${doc.status}`,
      ...(doc.status === 'failed' ? { error: doc.errorMessage } : {}),
    });
  } catch (error) {
    next(error);
  }
};

const getDocuments = async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.status) filter.status = req.query.status;
    if (req.query.fileFormat) filter.fileFormat = req.query.fileFormat;
    if (req.query.indexingStatus) filter.indexingStatus = req.query.indexingStatus;

    const docs = await documentService.getUserDocuments(req.user._id, filter);
    res.status(200).json({
      success: true,
      count: docs.length,
      data: docs,
    });
  } catch (error) {
    next(error);
  }
};

const reindexDocument = async (req, res, next) => {
  try {
    const doc = await documentService.reindexDocument(req.params.id, req.user._id);
    const ok = doc.indexingStatus === 'indexed';
    res.status(ok ? 200 : 502).json({
      success: ok,
      data: doc,
      message: ok
        ? 'Document indexed into Qdrant successfully'
        : `Document indexing failed: ${doc.indexingError || 'Unknown error'}`,
    });
  } catch (error) {
    next(error);
  }
};

const searchDocuments = async (req, res, next) => {
  try {
    const { query, topK, documentId } = req.body || {};
    const result = await documentService.searchUserDocuments({
      userId: req.user._id,
      query,
      topK,
      documentId,
    });
    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

const getDocumentById = async (req, res, next) => {
  try {
    const doc = await documentService.getDocumentById(req.params.id, req.user._id);
    res.status(200).json({
      success: true,
      data: doc,
    });
  } catch (error) {
    next(error);
  }
};

const deleteDocument = async (req, res, next) => {
  try {
    const result = await documentService.deleteDocument(req.params.id, req.user._id);
    res.status(200).json({
      success: true,
      data: result,
      message: 'Document deleted successfully',
    });
  } catch (error) {
    next(error);
  }
};

const askDocuments = async (req, res, next) => {
  try {
    const { question, documentIds, chatId, topK } = req.body || {};
    const result = await documentService.askDocuments({
      userId: req.user._id,
      question,
      documentIds,
      chatId,
      topK,
    });
    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

const getDocumentChats = async (req, res, next) => {
  try {
    const chats = await documentService.getDocumentChats(req.user._id);
    res.status(200).json({
      success: true,
      count: chats.length,
      data: chats,
    });
  } catch (error) {
    next(error);
  }
};

const getDocumentChatById = async (req, res, next) => {
  try {
    const chat = await documentService.getDocumentChatById(req.params.chatId, req.user._id);
    res.status(200).json({
      success: true,
      data: chat,
    });
  } catch (error) {
    next(error);
  }
};

const clearDocumentChat = async (req, res, next) => {
  try {
    const result = await documentService.clearDocumentChat(req.params.chatId, req.user._id);
    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  uploadDocument,
  getDocuments,
  getDocumentById,
  deleteDocument,
  reindexDocument,
  searchDocuments,
  askDocuments,
  getDocumentChats,
  getDocumentChatById,
  clearDocumentChat,
};
