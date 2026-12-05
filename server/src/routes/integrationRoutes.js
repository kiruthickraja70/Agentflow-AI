const express = require('express');
const router = express.Router();
const integrationController = require('../controllers/integrationController');
const { protect } = require('../middleware/auth');
const { validateObjectIdParam } = require('../validators/executionValidator');

// OAuth callback & HMAC-signed webhook endpoints
router.get('/google/callback', integrationController.googleCallback);
router.post('/webhooks/:id/ingest', validateObjectIdParam, integrationController.ingestWebhook);

router.use(protect);

router.get('/', integrationController.getDashboard);
router.post('/google/:provider/connect', integrationController.connectGoogleProvider);
router.post('/:idOrProvider/disconnect', integrationController.disconnectIntegration);
router.post('/approvals/:approvalId', integrationController.decideApproval);

// Gmail
router.get('/gmail/messages', integrationController.listGmail);
router.post('/gmail/draft', integrationController.draftGmail);
router.post('/gmail/send', integrationController.requestSendGmail);

// Google Drive
router.get('/drive/files', integrationController.listDrive);
router.post('/drive/import', integrationController.importDriveToDocs);

// Google Sheets
router.get('/sheets/read', integrationController.readSheet);
router.post('/sheets/append', integrationController.requestAppendSheet);

// Google Calendar
router.get('/calendar/events', integrationController.listCalendar);
router.post('/calendar/events', integrationController.requestCreateCalendarEvent);

// External APIs & Webhooks
router.post('/external', integrationController.registerExternal);
router.post('/external/:id/call', validateObjectIdParam, integrationController.callExternal);

module.exports = router;
