const express = require('express');
const router = express.Router();
const documentController = require('../controllers/documentController');
const { protect } = require('../middleware/auth');
const { uploadSingleDocument } = require('../middleware/uploadMiddleware');
const { createRateLimiter } = require('../middleware/rateLimitMiddleware');
const { validateObjectIdParam } = require('../validators/executionValidator');

const ragRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 20,
  keyPrefix: 'doc_rag',
});

router.use(protect);

router.post('/upload', uploadSingleDocument, documentController.uploadDocument);
router.post('/search', documentController.searchDocuments);
router.post('/ask', ragRateLimiter, documentController.askDocuments);
router.get('/chats', documentController.getDocumentChats);
router.get('/chats/:chatId', documentController.getDocumentChatById);
router.delete('/chats/:chatId', documentController.clearDocumentChat);
router.get('/', documentController.getDocuments);
router.get('/:id', validateObjectIdParam, documentController.getDocumentById);
router.post('/:id/reindex', validateObjectIdParam, documentController.reindexDocument);
router.delete('/:id', validateObjectIdParam, documentController.deleteDocument);

module.exports = router;
