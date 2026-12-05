const crypto = require('crypto');
const net = require('net');
const Integration = require('../models/Integration');
const IntegrationApproval = require('../models/IntegrationApproval');
const Task = require('../models/Task');
const Document = require('../models/Document');
const googleOAuth = require('./googleOAuthService');
const aiGateway = require('./aiGatewayService');
const { encryptSecret, decryptSecret, sha256Hex } = require('../utils/credentialCrypto');

const APPROVAL_TTL_MS = 15 * 60 * 1000;

function canonicalize(val) {
  if (val === null || typeof val !== 'object') return JSON.stringify(val);
  if (Array.isArray(val)) return `[${val.map(canonicalize).join(',')}]`;
  const keys = Object.keys(val).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(val[k])}`).join(',')}}`;
}

function isBlockedPrivateHost(hostname) {
  const host = String(hostname || '').toLowerCase().trim();
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  if (net.isIPv4(host)) {
    const parts = host.split('.').map(Number);
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
  }
  if (net.isIPv6(host)) {
    const low = host.toLowerCase();
    if (low === '::1' || low.startsWith('fc') || low.startsWith('fd') || low.startsWith('fe80')) {
      return true;
    }
  }
  return false;
}

class IntegrationService {
  async _appendLog(integration, { action, status, summary, target = '', requiresApproval = false }) {
    integration.activityLogs.push({
      action,
      status,
      summary,
      target,
      requiresApproval,
      timestamp: new Date(),
    });
    if (integration.activityLogs.length > 50) {
      integration.activityLogs = integration.activityLogs.slice(-50);
    }
    integration.lastSyncedAt = new Date();
    await integration.save();
  }

  async getDashboardData(userId) {
    const catalog = googleOAuth.getProviderCatalog();
    const existing = await Integration.find({ userId }).sort({ updatedAt: -1 });
    const byProvider = new Map(existing.map((i) => [i.provider, i]));

    const googleProviders = Object.entries(catalog).map(([provider, cfg]) => {
      const conn = byProvider.get(provider);
      return {
        provider,
        displayName: cfg.displayName,
        category: 'google_oauth',
        oauthConfigured: googleOAuth.isConfigured(),
        requiredScopes: cfg.scopes,
        _id: conn?._id || null,
        status: conn?.status || 'disconnected',
        accountEmail: conn?.accountEmail || null,
        scopes: conn?.scopes || [],
        lastSyncedAt: conn?.lastSyncedAt || null,
        lastError: conn?.lastError || null,
        activityLogs: (conn?.activityLogs || []).slice(-10).reverse(),
      };
    });

    const customIntegrations = existing
      .filter((i) => i.provider === 'custom_api' || i.provider === 'webhook')
      .map((i) => ({
        _id: i._id,
        provider: i.provider,
        displayName: i.displayName,
        category: i.provider,
        status: i.status,
        baseUrl: i.baseUrl,
        allowedDomains: i.allowedDomains,
        authType: i.authType,
        lastSyncedAt: i.lastSyncedAt,
        lastError: i.lastError,
        activityLogs: (i.activityLogs || []).slice(-10).reverse(),
      }));

    const pendingApprovals = await IntegrationApproval.find({
      userId,
      status: 'pending',
      expiresAt: { $gt: new Date() },
    })
      .select('-tokenHash')
      .sort({ createdAt: -1 });

    return {
      googleProviders,
      customIntegrations,
      pendingApprovals,
    };
  }

  async disconnectIntegration(userId, providerOrId) {
    const mongoose = require('mongoose');
    const query = mongoose.Types.ObjectId.isValid(providerOrId)
      ? { _id: providerOrId, userId }
      : { provider: providerOrId, userId };

    const integration = await Integration.findOne(query);
    if (!integration) {
      const err = new Error('Integration not found or unauthorized');
      err.statusCode = 404;
      throw err;
    }

    integration.status = 'disconnected';
    integration.accountEmail = null;
    integration.accountName = null;
    integration.scopes = [];
    integration.encryptedAccessToken = null;
    integration.encryptedRefreshToken = null;
    integration.tokenExpiresAt = null;
    integration.oauthStateHash = null;
    integration.pkceVerifierEncrypted = null;
    integration.lastError = null;
    await this._appendLog(integration, {
      action: 'DISCONNECTED',
      status: 'success',
      summary: `Disconnected ${integration.displayName}`,
    });

    return integration;
  }

  async _createApprovalChallenge({ userId, integration, action, payload }) {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = sha256Hex(rawToken);
    const paramHash = sha256Hex(canonicalize(payload));

    const challenge = await IntegrationApproval.create({
      userId,
      integrationId: integration._id,
      provider: integration.provider,
      action,
      payload,
      paramHash,
      tokenHash,
      status: 'pending',
      expiresAt: new Date(Date.now() + APPROVAL_TTL_MS),
    });

    await this._appendLog(integration, {
      action: `${action}_REQUESTED`,
      status: 'pending_approval',
      summary: `Awaiting human approval for ${action}`,
      target: payload.recipient || payload.spreadsheetId || payload.summary || '',
      requiresApproval: true,
    });

    return {
      approvalId: challenge._id,
      approvalToken: rawToken,
      action,
      provider: integration.provider,
      expiresAt: challenge.expiresAt,
      requiresApproval: true,
    };
  }

  async processApprovalDecision({ approvalId, userId, approvalToken, decision }) {
    const challenge = await IntegrationApproval.findOne({ _id: approvalId, userId });
    if (!challenge) {
      const err = new Error('Approval challenge not found or unauthorized');
      err.statusCode = 404;
      throw err;
    }

    if (challenge.status !== 'pending') {
      const err = new Error(`Approval challenge has already been ${challenge.status}`);
      err.statusCode = 409;
      throw err;
    }

    if (challenge.expiresAt <= new Date()) {
      challenge.status = 'expired';
      await challenge.save();
      const err = new Error('Approval challenge has expired');
      err.statusCode = 410;
      throw err;
    }

    if (decision === 'reject') {
      challenge.status = 'rejected';
      challenge.consumedAt = new Date();
      await challenge.save();
      return { status: 'rejected', approvalId: challenge._id };
    }

    if (!approvalToken) {
      const err = new Error('approvalToken is required to approve write operation');
      err.statusCode = 400;
      throw err;
    }

    const suppliedHash = sha256Hex(approvalToken);
    const expectedParamHash = sha256Hex(canonicalize(challenge.payload));
    const tokenMatch = crypto.timingSafeEqual(
      Buffer.from(suppliedHash, 'utf8'),
      Buffer.from(challenge.tokenHash, 'utf8')
    );
    const paramMatch = expectedParamHash === challenge.paramHash;

    if (!tokenMatch || !paramMatch) {
      const err = new Error('Invalid approval token or tampered action parameters');
      err.statusCode = 403;
      throw err;
    }

    // Atomic single-use consumption
    const consumed = await IntegrationApproval.findOneAndUpdate(
      { _id: challenge._id, userId, status: 'pending', expiresAt: { $gt: new Date() } },
      { $set: { status: 'approved', consumedAt: new Date() } },
      { new: true }
    );
    if (!consumed) {
      const err = new Error('Approval challenge was already consumed');
      err.statusCode = 409;
      throw err;
    }

    const executionResult = await this._executeApprovedExternalWrite(consumed);
    return {
      status: 'approved',
      approvalId: consumed._id,
      action: consumed.action,
      result: executionResult,
    };
  }

  async _executeApprovedExternalWrite(challenge) {
    const { userId, provider, action, payload } = challenge;
    const { accessToken, integration } = await googleOAuth.getValidAccessToken(userId, provider);

    if (provider === 'gmail' && action === 'send_email') {
      const rawLines = [
        `To: ${payload.recipient}`,
        `Subject: ${payload.subject}`,
        'Content-Type: text/plain; charset="UTF-8"',
        '',
        payload.body || '',
      ];
      const raw = Buffer.from(rawLines.join('\r\n')).toString('base64url');
      const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ raw }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || 'Gmail send failed');
      await this._appendLog(integration, {
        action: 'GMAIL_SEND',
        status: 'success',
        summary: `Sent email to ${payload.recipient}`,
        target: payload.recipient,
        requiresApproval: true,
      });
      return data;
    }

    if (provider === 'google_sheets' && action === 'append_row') {
      const range = encodeURIComponent(payload.range || 'Sheet1!A1');
      const url = `https://sheets.googleapis.com/v4/spreadsheets/${payload.spreadsheetId}/values/${range}:append?valueInputOption=USER_ENTERED`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ values: [payload.rowValues] }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || 'Google Sheets append failed');
      await this._appendLog(integration, {
        action: 'SHEETS_APPEND',
        status: 'success',
        summary: `Appended row to ${payload.spreadsheetId}`,
        target: payload.spreadsheetId,
        requiresApproval: true,
      });
      return data;
    }

    if (provider === 'google_sheets' && action === 'update_cells') {
      const range = encodeURIComponent(payload.range);
      const url = `https://sheets.googleapis.com/v4/spreadsheets/${payload.spreadsheetId}/values/${range}?valueInputOption=USER_ENTERED`;
      const res = await fetch(url, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ values: payload.values }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || 'Google Sheets update failed');
      await this._appendLog(integration, {
        action: 'SHEETS_UPDATE',
        status: 'success',
        summary: `Updated cells ${payload.range} in ${payload.spreadsheetId}`,
        target: payload.spreadsheetId,
        requiresApproval: true,
      });
      return data;
    }

    if (provider === 'google_calendar' && action === 'create_event') {
      const res = await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          summary: payload.summary,
          description: payload.description || '',
          start: { dateTime: payload.startTime },
          end: { dateTime: payload.endTime },
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || 'Google Calendar create event failed');
      await this._appendLog(integration, {
        action: 'CALENDAR_CREATE',
        status: 'success',
        summary: `Created event "${payload.summary}"`,
        target: data.id || payload.summary,
        requiresApproval: true,
      });
      return data;
    }

    if (provider === 'google_calendar' && action === 'update_event') {
      const res = await fetch(
        `https://www.googleapis.com/calendar/v3/calendars/primary/events/${payload.eventId}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload.updates || {}),
        }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || 'Google Calendar update failed');
      await this._appendLog(integration, {
        action: 'CALENDAR_UPDATE',
        status: 'success',
        summary: `Updated event ${payload.eventId}`,
        target: payload.eventId,
        requiresApproval: true,
      });
      return data;
    }

    if (provider === 'google_calendar' && action === 'delete_event') {
      const res = await fetch(
        `https://www.googleapis.com/calendar/v3/calendars/primary/events/${payload.eventId}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${accessToken}` },
        }
      );
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.error?.message || 'Google Calendar delete failed');
      }
      await this._appendLog(integration, {
        action: 'CALENDAR_DELETE',
        status: 'success',
        summary: `Deleted event ${payload.eventId}`,
        target: payload.eventId,
        requiresApproval: true,
      });
      return { deleted: true, eventId: payload.eventId };
    }

    throw new Error(`Unsupported approved action: ${provider}/${action}`);
  }

  // ==================== GMAIL ====================
  async listGmailMessages(userId, { q = '', maxResults = 5 } = {}) {
    const { accessToken, integration } = await googleOAuth.getValidAccessToken(userId, 'gmail');
    const limit = Math.min(Math.max(Number(maxResults) || 5, 1), 25);
    const params = new URLSearchParams({ maxResults: String(limit) });
    if (q) params.append('q', q);

    const listRes = await fetch(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages?${params.toString()}`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    const listData = await listRes.json();
    if (!listRes.ok) throw new Error(listData.error?.message || 'Gmail list failed');

    const messages = [];
    for (const m of (listData.messages || []).slice(0, limit)) {
      const detailRes = await fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${m.id}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date`,
        { headers: { Authorization: `Bearer ${accessToken}` } }
      );
      if (detailRes.ok) {
        const d = await detailRes.json();
        const hdrs = Object.fromEntries(
          (d.payload?.headers || []).map((h) => [String(h.name || '').toLowerCase(), h.value])
        );
        const snippet = d.snippet || '';
        const subject = hdrs.subject || '(No Subject)';
        const from = hdrs.from || 'Unknown';
        const date = hdrs.date || '';
        const combined = `${subject} ${snippet}`.toLowerCase();
        const category = combined.includes('urgent') || combined.includes('error')
          ? 'incident_escalation'
          : combined.includes('invoice') || combined.includes('billing')
          ? 'billing'
          : 'general';
        messages.push({
          id: d.id,
          threadId: d.threadId,
          subject,
          from,
          date,
          snippet,
          classification: category,
        });
      }
    }

    await this._appendLog(integration, {
      action: 'GMAIL_LIST',
      status: 'success',
      summary: `Listed ${messages.length} email(s)`,
    });
    return messages;
  }

  async draftGmailMessage(userId, { recipient, subject, body }) {
    const { accessToken, integration } = await googleOAuth.getValidAccessToken(userId, 'gmail');
    const raw = Buffer.from(
      `To: ${recipient}\r\nSubject: ${subject}\r\nContent-Type: text/plain; charset="UTF-8"\r\n\r\n${body || ''}`
    ).toString('base64url');

    const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/drafts', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ message: { raw } }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error?.message || 'Gmail draft failed');

    await this._appendLog(integration, {
      action: 'GMAIL_DRAFT',
      status: 'success',
      summary: `Created draft to ${recipient}`,
      target: recipient,
    });
    return data;
  }

  async requestSendGmail(userId, { recipient, subject, body }) {
    const { integration } = await googleOAuth.getValidAccessToken(userId, 'gmail');
    return this._createApprovalChallenge({
      userId,
      integration,
      action: 'send_email',
      payload: { recipient, subject, body: body || '' },
    });
  }

  // ==================== GOOGLE DRIVE ====================
  async listDriveFiles(userId, { q = '', pageSize = 5 } = {}) {
    const { accessToken, integration } = await googleOAuth.getValidAccessToken(userId, 'google_drive');
    const limit = Math.min(Math.max(Number(pageSize) || 5, 1), 50);
    const params = new URLSearchParams({
      pageSize: String(limit),
      orderBy: 'modifiedTime desc',
      fields: 'files(id,name,mimeType,size,modifiedTime,owners(displayName,emailAddress))',
    });
    if (q) params.append('q', `name contains '${String(q).replace(/'/g, "\\'")}' and trashed = false`);

    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    const data = await res.json();
    if (!res.ok) throw new Error(data.error?.message || 'Drive list failed');

    const files = (data.files || []).map((f) => ({
      id: f.id,
      name: f.name,
      mimeType: f.mimeType,
      size: f.size || null,
      modifiedTime: f.modifiedTime || null,
      owners: Array.isArray(f.owners)
        ? f.owners.map((o) => ({
            displayName: o.displayName || null,
            emailAddress: o.emailAddress || null,
          }))
        : [],
    }));

    await this._appendLog(integration, {
      action: 'DRIVE_LIST',
      status: 'success',
      summary: `Listed ${files.length} Drive file(s)`,
    });
    return files;
  }

  async importDriveFileToDocumentIntelligence(userId, { fileId, fileName, mimeType = 'text/plain' }) {
    const { accessToken, integration } = await googleOAuth.getValidAccessToken(userId, 'google_drive');
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (!res.ok) throw new Error(`Failed to download Drive file (${res.status})`);
    const buf = Buffer.from(await res.arrayBuffer());

    const extracted = await aiGateway.extractDocument({
      filename: fileName || `drive_${fileId}.txt`,
      mimeType,
      contentBase64: buf.toString('base64'),
    });

    const doc = await Document.create({
      userId,
      originalName: fileName || `drive_${fileId}.txt`,
      storedName: `drive_${fileId}`,
      storagePath: `drive/${fileId}`,
      fileFormat: extracted.file_format || 'txt',
      mimeType,
      sizeBytes: buf.length,
      sha256Hash: sha256Hex(buf),
      status: 'completed',
      pageCount: extracted.page_count ?? null,
      sectionCount: extracted.section_count || 0,
      wordCount: extracted.word_count || 0,
      totalCharacters: extracted.total_characters || 0,
      extractedText: extracted.full_text || '',
      sections: (extracted.sections || []).map((s) => ({
        sectionIndex: s.section_index,
        pageNumber: s.page_number ?? null,
        slideNumber: s.slide_number ?? null,
        sheetName: s.sheet_name ?? null,
        heading: s.heading ?? null,
        text: s.text,
      })),
      sourceMetadata: { ...(extracted.metadata || {}), source: 'google_drive', driveFileId: fileId },
    });

    await this._appendLog(integration, {
      action: 'DRIVE_IMPORT_DOC',
      status: 'success',
      summary: `Imported "${doc.originalName}" to Document Intelligence`,
      target: String(doc._id),
    });
    return doc;
  }

  // ==================== GOOGLE SHEETS ====================
  async listSpreadsheets(userId, { q = '', pageSize = 5 } = {}) {
    const { accessToken, integration } = await googleOAuth.getValidAccessToken(userId, 'google_sheets');
    const limit = Math.min(Math.max(Number(pageSize) || 5, 1), 50);
    let driveQuery = "mimeType='application/vnd.google-apps.spreadsheet' and trashed = false";
    if (q && String(q).trim()) {
      driveQuery += ` and name contains '${String(q).trim().replace(/'/g, "\\'")}'`;
    }

    const params = new URLSearchParams({
      pageSize: String(limit),
      orderBy: 'modifiedTime desc',
      q: driveQuery,
      fields: 'files(id,name,mimeType,modifiedTime,owners(displayName,emailAddress))',
    });

    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error?.message || `Google Sheets listing failed (HTTP ${res.status})`);
    }

    const spreadsheets = (data.files || []).map((f) => ({
      id: f.id,
      name: f.name,
      mimeType: f.mimeType,
      modifiedTime: f.modifiedTime || null,
      owners: Array.isArray(f.owners)
        ? f.owners.map((o) => ({
            displayName: o.displayName || null,
            emailAddress: o.emailAddress || null,
          }))
        : [],
    }));

    await this._appendLog(integration, {
      action: 'SHEETS_LIST',
      status: 'success',
      summary: `Listed ${spreadsheets.length} Google Sheets spreadsheet(s)`,
    });
    return spreadsheets;
  }

  async readSheet(userId, { spreadsheetId, range = 'Sheet1!A1:Z50' }) {
    const { accessToken, integration } = await googleOAuth.getValidAccessToken(userId, 'google_sheets');
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}`;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error?.message || 'Google Sheets read failed');

    await this._appendLog(integration, {
      action: 'SHEETS_READ',
      status: 'success',
      summary: `Read range ${range} from ${spreadsheetId}`,
      target: spreadsheetId,
    });
    return data;
  }

  async requestAppendSheetRow(userId, { spreadsheetId, range = 'Sheet1!A1', rowValues = [] }) {
    const { integration } = await googleOAuth.getValidAccessToken(userId, 'google_sheets');
    return this._createApprovalChallenge({
      userId,
      integration,
      action: 'append_row',
      payload: { spreadsheetId, range, rowValues },
    });
  }

  // ==================== GOOGLE CALENDAR ====================
  async listCalendarEvents(userId, { q = '', maxResults = 5 } = {}) {
    const { accessToken, integration } = await googleOAuth.getValidAccessToken(userId, 'google_calendar');
    const limit = Math.min(Math.max(Number(maxResults) || 5, 1), 50);
    const params = new URLSearchParams({
      maxResults: String(limit),
      singleEvents: 'true',
      orderBy: 'startTime',
      timeMin: new Date().toISOString(),
    });
    if (q && String(q).trim()) params.append('q', String(q).trim());

    const res = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/primary/events?${params.toString()}`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    const data = await res.json();
    if (!res.ok) throw new Error(data.error?.message || `Google Calendar list failed (HTTP ${res.status})`);

    const events = (data.items || []).map((ev) => ({
      id: ev.id,
      title: ev.summary || '(No title)',
      summary: ev.summary || '(No title)',
      start: ev.start?.dateTime || ev.start?.date || null,
      end: ev.end?.dateTime || ev.end?.date || null,
      attendees: Array.isArray(ev.attendees)
        ? ev.attendees.map((a) => ({
            email: a.email || null,
            displayName: a.displayName || null,
            responseStatus: a.responseStatus || null,
          }))
        : [],
      htmlLink: ev.htmlLink || null,
      status: ev.status || null,
    }));

    await this._appendLog(integration, {
      action: 'CALENDAR_LIST',
      status: 'success',
      summary: `Listed ${events.length} upcoming event(s)`,
    });
    return events;
  }

  async requestCreateCalendarEvent(userId, { summary, description = '', startTime, endTime, taskId = null }) {
    const { integration } = await googleOAuth.getValidAccessToken(userId, 'google_calendar');
    let eventSummary = summary;
    let eventDesc = description;

    if (taskId) {
      const task = await Task.findOne({ _id: taskId, userId });
      if (!task) {
        const err = new Error('Linked task not found or unauthorized');
        err.statusCode = 404;
        throw err;
      }
      eventSummary = eventSummary || task.title;
      eventDesc = eventDesc || task.description;
    }

    return this._createApprovalChallenge({
      userId,
      integration,
      action: 'create_event',
      payload: { summary: eventSummary, description: eventDesc, startTime, endTime },
    });
  }

  // ==================== CONTROLLED EXTERNAL APIS & WEBHOOKS ====================
  async registerExternalConnection({ userId, provider = 'custom_api', displayName, baseUrl, allowedDomains = [], authType = 'bearer', apiSecret = '' }) {
    if (!displayName || !String(displayName).trim()) {
      const err = new Error('displayName is required');
      err.statusCode = 400;
      throw err;
    }

    let normalizedDomains = (allowedDomains || []).map((d) => String(d).toLowerCase().trim()).filter(Boolean);

    if (provider === 'custom_api') {
      if (!baseUrl) {
        const err = new Error('baseUrl is required for External API integration');
        err.statusCode = 400;
        throw err;
      }
      const parsed = new URL(baseUrl);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        const err = new Error('Only HTTP/HTTPS protocols are permitted');
        err.statusCode = 400;
        throw err;
      }
      if (isBlockedPrivateHost(parsed.hostname)) {
        const err = new Error(`Blocked host "${parsed.hostname}": internal/private/loopback targets are forbidden (Anti-SSRF).`);
        err.statusCode = 403;
        throw err;
      }
      if (!normalizedDomains.includes(parsed.hostname.toLowerCase())) {
        normalizedDomains.push(parsed.hostname.toLowerCase());
      }
    }

    const integration = await Integration.create({
      userId,
      provider,
      displayName: displayName.trim(),
      status: 'connected',
      baseUrl: baseUrl || null,
      allowedDomains: normalizedDomains,
      authType,
      encryptedApiSecret: apiSecret ? encryptSecret(apiSecret) : null,
      webhookSecretHash: provider === 'webhook' && apiSecret ? sha256Hex(apiSecret) : null,
      activityLogs: [
        {
          action: 'CONNECTION_REGISTERED',
          status: 'success',
          summary: `Registered ${provider} (${displayName.trim()})`,
        },
      ],
    });

    return {
      _id: integration._id,
      provider: integration.provider,
      displayName: integration.displayName,
      status: integration.status,
      baseUrl: integration.baseUrl,
      allowedDomains: integration.allowedDomains,
      authType: integration.authType,
    };
  }

  async callExternalApi({ integrationId, userId, method = 'GET', path = '/', body = null }) {
    const integration = await Integration.findOne({
      _id: integrationId,
      userId,
      provider: 'custom_api',
    }).select('+encryptedApiSecret');

    if (!integration) {
      const err = new Error('External API integration not found or unauthorized');
      err.statusCode = 404;
      throw err;
    }

    const targetUrl = new URL(path, integration.baseUrl);
    const host = targetUrl.hostname.toLowerCase();
    if (isBlockedPrivateHost(host)) {
      const err = new Error('Blocked SSRF target host');
      err.statusCode = 403;
      throw err;
    }
    if (!integration.allowedDomains.includes(host)) {
      const err = new Error(`Host "${host}" is not in the integration's allowlisted domains`);
      err.statusCode = 403;
      throw err;
    }

    const headers = { 'Content-Type': 'application/json' };
    if (integration.encryptedApiSecret) {
      const secret = decryptSecret(integration.encryptedApiSecret);
      if (integration.authType === 'bearer') headers.Authorization = `Bearer ${secret}`;
      else if (integration.authType === 'api_key') headers['x-api-key'] = secret;
    }

    const res = await fetch(targetUrl.toString(), {
      method: method.toUpperCase(),
      headers,
      ...(body && method.toUpperCase() !== 'GET' ? { body: JSON.stringify(body) } : {}),
    });

    const text = await res.text();
    let parsedBody;
    try {
      parsedBody = JSON.parse(text);
    } catch {
      parsedBody = text;
    }

    await this._appendLog(integration, {
      action: `EXTERNAL_${method.toUpperCase()}`,
      status: res.ok ? 'success' : 'failed',
      summary: `${method.toUpperCase()} ${targetUrl.pathname} -> HTTP ${res.status}`,
      target: targetUrl.hostname,
    });

    return { status: res.status, ok: res.ok, data: parsedBody };
  }

  async verifyAndIngestWebhook({ integrationId, signatureHeader, rawBody }) {
    const integration = await Integration.findOne({
      _id: integrationId,
      provider: 'webhook',
    }).select('+encryptedApiSecret');

    if (!integration || integration.status !== 'connected') {
      const err = new Error('Webhook integration not found or inactive');
      err.statusCode = 404;
      throw err;
    }

    if (!integration.encryptedApiSecret || !signatureHeader) {
      const err = new Error('Missing webhook secret or x-webhook-signature header');
      err.statusCode = 401;
      throw err;
    }

    const secret = decryptSecret(integration.encryptedApiSecret);
    const expectedSig = crypto
      .createHmac('sha256', secret)
      .update(rawBody || '', 'utf8')
      .digest('hex');

    const provided = String(signatureHeader).replace(/^sha256=/, '').trim();
    if (
      provided.length !== expectedSig.length ||
      !crypto.timingSafeEqual(Buffer.from(provided, 'utf8'), Buffer.from(expectedSig, 'utf8'))
    ) {
      await this._appendLog(integration, {
        action: 'WEBHOOK_REJECTED',
        status: 'failed',
        summary: 'Invalid HMAC-SHA256 webhook signature',
      });
      const err = new Error('Invalid webhook HMAC signature');
      err.statusCode = 401;
      throw err;
    }

    await this._appendLog(integration, {
      action: 'WEBHOOK_VERIFIED',
      status: 'success',
      summary: 'Verified and accepted incoming webhook event',
    });

    return { accepted: true, integrationId: integration._id };
  }
}

module.exports = new IntegrationService();
