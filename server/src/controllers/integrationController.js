const googleOAuth = require('../services/googleOAuthService');
const integrationService = require('../services/integrationService');

const getDashboard = async (req, res, next) => {
  try {
    const data = await integrationService.getDashboardData(req.user._id);
    res.status(200).json({ success: true, data });
  } catch (error) {
    next(error);
  }
};

const connectGoogleProvider = async (req, res, next) => {
  try {
    const result = await googleOAuth.initiateOAuth({
      userId: req.user._id,
      provider: req.params.provider,
    });
    res.status(200).json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
};

const googleCallback = async (req, res) => {
  const clientUrl = process.env.CLIENT_URL || 'http://localhost:5173';
  try {
    const integration = await googleOAuth.handleCallback({
      code: req.query.code,
      state: req.query.state,
      oauthError: req.query.error || null,
    });
    res.redirect(`${clientUrl}/integrations?connected=${encodeURIComponent(integration.provider)}`);
  } catch (error) {
    res.redirect(`${clientUrl}/integrations?error=${encodeURIComponent(error.message)}`);
  }
};

const disconnectIntegration = async (req, res, next) => {
  try {
    const result = await integrationService.disconnectIntegration(req.user._id, req.params.idOrProvider);
    res.status(200).json({ success: true, data: { status: result.status, provider: result.provider } });
  } catch (error) {
    next(error);
  }
};

const decideApproval = async (req, res, next) => {
  try {
    const { approvalToken, decision = 'approve' } = req.body || {};
    const result = await integrationService.processApprovalDecision({
      approvalId: req.params.approvalId,
      userId: req.user._id,
      approvalToken,
      decision,
    });
    res.status(200).json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
};

// Gmail
const listGmail = async (req, res, next) => {
  try {
    const messages = await integrationService.listGmailMessages(req.user._id, req.query);
    res.status(200).json({ success: true, count: messages.length, data: messages });
  } catch (error) {
    next(error);
  }
};

const draftGmail = async (req, res, next) => {
  try {
    const draft = await integrationService.draftGmailMessage(req.user._id, req.body || {});
    res.status(201).json({ success: true, data: draft });
  } catch (error) {
    next(error);
  }
};

const requestSendGmail = async (req, res, next) => {
  try {
    const challenge = await integrationService.requestSendGmail(req.user._id, req.body || {});
    res.status(202).json({ success: true, data: challenge });
  } catch (error) {
    next(error);
  }
};

// Google Drive
const listDrive = async (req, res, next) => {
  try {
    const files = await integrationService.listDriveFiles(req.user._id, req.query);
    res.status(200).json({ success: true, count: files.length, data: files });
  } catch (error) {
    next(error);
  }
};

const importDriveToDocs = async (req, res, next) => {
  try {
    const doc = await integrationService.importDriveFileToDocumentIntelligence(req.user._id, req.body || {});
    res.status(201).json({ success: true, data: doc });
  } catch (error) {
    next(error);
  }
};

// Google Sheets
const readSheet = async (req, res, next) => {
  try {
    const data = await integrationService.readSheet(req.user._id, req.query);
    res.status(200).json({ success: true, data });
  } catch (error) {
    next(error);
  }
};

const requestAppendSheet = async (req, res, next) => {
  try {
    const challenge = await integrationService.requestAppendSheetRow(req.user._id, req.body || {});
    res.status(202).json({ success: true, data: challenge });
  } catch (error) {
    next(error);
  }
};

// Google Calendar
const listCalendar = async (req, res, next) => {
  try {
    const events = await integrationService.listCalendarEvents(req.user._id, req.query);
    res.status(200).json({ success: true, count: events.length, data: events });
  } catch (error) {
    next(error);
  }
};

const requestCreateCalendarEvent = async (req, res, next) => {
  try {
    const challenge = await integrationService.requestCreateCalendarEvent(req.user._id, req.body || {});
    res.status(202).json({ success: true, data: challenge });
  } catch (error) {
    next(error);
  }
};

// External APIs & Webhooks
const registerExternal = async (req, res, next) => {
  try {
    const created = await integrationService.registerExternalConnection({
      userId: req.user._id,
      ...(req.body || {}),
    });
    res.status(201).json({ success: true, data: created });
  } catch (error) {
    next(error);
  }
};

const callExternal = async (req, res, next) => {
  try {
    const result = await integrationService.callExternalApi({
      integrationId: req.params.id,
      userId: req.user._id,
      ...(req.body || {}),
    });
    res.status(200).json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
};

const ingestWebhook = async (req, res, next) => {
  try {
    const rawBody = JSON.stringify(req.body || {});
    const result = await integrationService.verifyAndIngestWebhook({
      integrationId: req.params.id,
      signatureHeader: req.headers['x-webhook-signature'],
      rawBody,
    });
    res.status(200).json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  getDashboard,
  connectGoogleProvider,
  googleCallback,
  disconnectIntegration,
  decideApproval,
  listGmail,
  draftGmail,
  requestSendGmail,
  listDrive,
  importDriveToDocs,
  readSheet,
  requestAppendSheet,
  listCalendar,
  requestCreateCalendarEvent,
  registerExternal,
  callExternal,
  ingestWebhook,
};
