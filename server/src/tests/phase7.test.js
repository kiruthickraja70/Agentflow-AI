const assert = require('assert');
const crypto = require('crypto');
const http = require('http');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const { encryptSecret, decryptSecret } = require('../utils/credentialCrypto');

let httpServer;
let mongod;
let baseUrl;

async function registerUser(name, email, password) {
  const res = await fetch(`${baseUrl}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, email, password }),
  });
  const data = await res.json();
  assert.strictEqual(res.status, 201);
  return { token: data.data.token, userId: data.data.user._id || data.data.user.id };
}

async function api(reqPath, token, options = {}) {
  const res = await fetch(`${baseUrl}${reqPath}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return { status: res.status, data, headers: res.headers };
}

async function runPhase7Tests() {
  console.log('\n=== RUNNING PHASE 7 EXTERNAL INTEGRATIONS & SECURITY TESTS ===\n');

  const originalFetch = global.fetch;

  try {
    process.env.CREDENTIAL_ENCRYPTION_KEY = 'phase7_test_encryption_key_32bytes_ok';
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'agentflow_test_jwt_secret_7';
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;

    // 1. AES-256-GCM encryption & tamper detection
    const cipher = encryptSecret('ya29.super_secret_token');
    assert.ok(cipher && !cipher.includes('ya29.super_secret_token'));
    assert.strictEqual(decryptSecret(cipher), 'ya29.super_secret_token');
    assert.throws(() => decryptSecret(cipher.slice(0, -4) + 'ffff'));
    console.log('✓ AES-256-GCM credential encryption & tamper detection verified');

    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
    console.log('✓ MongoDB test instance connected');

    const app = require('../app');
    const Integration = require('../models/Integration');
    const Task = require('../models/Task');

    httpServer = http.createServer(app);
    await new Promise((resolve) => {
      httpServer.listen(0, () => {
        baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
        resolve();
      });
    });

    const userA = await registerUser('Alice Int', 'alice.p7@example.com', 'Password123!');
    const userB = await registerUser('Bob Int', 'bob.p7@example.com', 'Password123!');

    // 2. Unconfigured Google OAuth cleanly returns 503 (never fabricates connection)
    const unconf = await api('/api/v1/integrations/google/gmail/connect', userA.token, {
      method: 'POST',
    });
    assert.strictEqual(unconf.status, 503);
    console.log('✓ Unconfigured Google OAuth rejected cleanly with 503');

    // Configure test OAuth client ID/secret and mock external Google endpoints via fetch
    process.env.GOOGLE_CLIENT_ID = 'test_google_client_id';
    process.env.GOOGLE_CLIENT_SECRET = 'test_google_client_secret';

    const mockApiCalls = [];
    global.fetch = async (url, opts = {}) => {
      const u = String(url);
      // Forward local test server calls to real fetch
      if (u.startsWith(baseUrl)) {
        return originalFetch(url, opts);
      }
      mockApiCalls.push({ url: u, method: opts.method || 'GET', headers: opts.headers || {} });

      if (u === 'https://oauth2.googleapis.com/token') {
        return new Response(
          JSON.stringify({
            access_token: 'mock_access_token_v1',
            refresh_token: 'mock_refresh_token_v1',
            expires_in: 3600,
            scope: 'https://www.googleapis.com/auth/gmail.readonly',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (u === 'https://www.googleapis.com/oauth2/v2/userinfo') {
        return new Response(
          JSON.stringify({ email: 'alice.gmail@example.com', name: 'Alice Gmail' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (u.startsWith('https://gmail.googleapis.com/gmail/v1/users/me/messages?')) {
        return new Response(JSON.stringify({ messages: [{ id: 'msg_1' }] }), { status: 200 });
      }
      if (u.includes('gmail/v1/users/me/messages/msg_1')) {
        return new Response(
          JSON.stringify({
            id: 'msg_1',
            threadId: 'th_1',
            snippet: 'Urgent production error on API gateway',
            payload: { headers: [{ name: 'Subject', value: 'Urgent Outage' }, { name: 'From', value: 'ops@acme.com' }] },
          }),
          { status: 200 }
        );
      }
      if (u === 'https://gmail.googleapis.com/gmail/v1/users/me/drafts') {
        return new Response(JSON.stringify({ id: 'draft_1' }), { status: 200 });
      }
      if (u === 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send') {
        return new Response(JSON.stringify({ id: 'sent_1', labelIds: ['SENT'] }), { status: 200 });
      }
      if (u.startsWith('https://www.googleapis.com/drive/v3/files?')) {
        return new Response(
          JSON.stringify({ files: [{ id: 'file_1', name: 'Q4_Report.pdf', mimeType: 'application/pdf' }] }),
          { status: 200 }
        );
      }
      if (u.includes('sheets.googleapis.com/v4/spreadsheets/sheet_1/values/')) {
        return new Response(
          JSON.stringify({ range: 'Sheet1!A1:B2', values: [['Month', 'Revenue'], ['Jan', '10000']] }),
          { status: 200 }
        );
      }
      if (u.startsWith('https://www.googleapis.com/calendar/v3/calendars/primary/events')) {
        return new Response(
          JSON.stringify(
            opts.method === 'POST'
              ? { id: 'evt_1', summary: 'Incident Review' }
              : { items: [{ id: 'evt_1', summary: 'Standup' }] }
          ),
          { status: 200 }
        );
      }
      if (u === 'https://api.example.com/v1/ping') {
        return new Response(JSON.stringify({ ok: true, service: 'external-mock' }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: 'Unhandled mock URL: ' + u }), { status: 404 });
    };

    // 3. OAuth PKCE initiation & callback (mocked Google OAuth)
    const connRes = await api('/api/v1/integrations/google/gmail/connect', userA.token, {
      method: 'POST',
    });
    assert.strictEqual(connRes.status, 200);
    assert.ok(connRes.data.data.authUrl.includes('code_challenge_method=S256'));
    const state = connRes.data.data.state;

    // Invalid state rejected
    const badCb = await originalFetch(`${baseUrl}/api/v1/integrations/google/callback?code=abc&state=tampered`, {
      redirect: 'manual',
    });
    assert.ok(badCb.headers.get('location').includes('error='));

    // Valid callback connects Gmail & encrypts tokens
    const okCb = await originalFetch(`${baseUrl}/api/v1/integrations/google/callback?code=auth_code_1&state=${encodeURIComponent(state)}`, {
      redirect: 'manual',
    });
    assert.ok(okCb.headers.get('location').includes('connected=gmail'));

    // Verify dashboard NEVER exposes tokens
    const dash = await api('/api/v1/integrations', userA.token);
    assert.strictEqual(dash.status, 200);
    const dashStr = JSON.stringify(dash.data);
    assert.strictEqual(dashStr.includes('mock_access_token'), false);
    assert.strictEqual(dashStr.includes('mock_refresh_token'), false);
    console.log('✓ OAuth PKCE flow, state validation, and token isolation verified');

    // 4. Token refresh when expired
    await Integration.updateOne(
      { userId: userA.userId, provider: 'gmail' },
      { $set: { tokenExpiresAt: new Date(Date.now() - 60000) } }
    );
    const msgsRes = await api('/api/v1/integrations/gmail/messages', userA.token);
    assert.strictEqual(msgsRes.status, 200);
    assert.strictEqual(msgsRes.data.data[0].classification, 'incident_escalation');
    assert.ok(mockApiCalls.some((c) => c.url === 'https://oauth2.googleapis.com/token'));
    console.log('✓ Automatic OAuth token refresh & Gmail list/classify verified');

    // 5. Gmail draft & cryptographic approval-gated send
    const draftRes = await api('/api/v1/integrations/gmail/draft', userA.token, {
      method: 'POST',
      body: JSON.stringify({ recipient: 'ops@acme.com', subject: 'Update', body: 'Investigating.' }),
    });
    assert.strictEqual(draftRes.status, 201);

    const sendReq = await api('/api/v1/integrations/gmail/send', userA.token, {
      method: 'POST',
      body: JSON.stringify({ recipient: 'ops@acme.com', subject: 'Update', body: 'Resolved.' }),
    });
    assert.strictEqual(sendReq.status, 202);
    const { approvalId, approvalToken } = sendReq.data.data;

    // Cross-user approval rejected (404)
    const crossApp = await api(`/api/v1/integrations/approvals/${approvalId}`, userB.token, {
      method: 'POST',
      body: JSON.stringify({ approvalToken, decision: 'approve' }),
    });
    assert.strictEqual(crossApp.status, 404);

    // Wrong token rejected (403)
    const wrongTok = await api(`/api/v1/integrations/approvals/${approvalId}`, userA.token, {
      method: 'POST',
      body: JSON.stringify({ approvalToken: 'bad_token', decision: 'approve' }),
    });
    assert.strictEqual(wrongTok.status, 403);

    // Valid token executes send; replay rejected (409)
    const okApp = await api(`/api/v1/integrations/approvals/${approvalId}`, userA.token, {
      method: 'POST',
      body: JSON.stringify({ approvalToken, decision: 'approve' }),
    });
    assert.strictEqual(okApp.status, 200);
    assert.strictEqual(okApp.data.data.result.id, 'sent_1');

    const replayApp = await api(`/api/v1/integrations/approvals/${approvalId}`, userA.token, {
      method: 'POST',
      body: JSON.stringify({ approvalToken, decision: 'approve' }),
    });
    assert.strictEqual(replayApp.status, 409);
    console.log('✓ Gmail send cryptographic approval gate & replay prevention verified');

    // 6. Connect Drive, Sheets, Calendar directly for unit operation tests (mocked Google APIs)
    for (const prov of ['google_drive', 'google_sheets', 'google_calendar']) {
      await Integration.create({
        userId: userA.userId,
        provider: prov,
        displayName: prov,
        status: 'connected',
        encryptedAccessToken: encryptSecret('mock_tok'),
        encryptedRefreshToken: encryptSecret('mock_ref'),
        tokenExpiresAt: new Date(Date.now() + 3600000),
      });
    }

    const driveRes = await api('/api/v1/integrations/drive/files', userA.token);
    assert.strictEqual(driveRes.status, 200);
    assert.strictEqual(driveRes.data.data[0].name, 'Q4_Report.pdf');

    const sheetRead = await api('/api/v1/integrations/sheets/read?spreadsheetId=sheet_1', userA.token);
    assert.strictEqual(sheetRead.status, 200);
    const sheetReq = await api('/api/v1/integrations/sheets/append', userA.token, {
      method: 'POST',
      body: JSON.stringify({ spreadsheetId: 'sheet_1', rowValues: ['Feb', '15000'] }),
    });
    assert.strictEqual(sheetReq.status, 202);
    const sheetApp = await api(`/api/v1/integrations/approvals/${sheetReq.data.data.approvalId}`, userA.token, {
      method: 'POST',
      body: JSON.stringify({ approvalToken: sheetReq.data.data.approvalToken, decision: 'approve' }),
    });
    assert.strictEqual(sheetApp.status, 200);

    const task = await Task.create({ userId: userA.userId, title: 'Incident Review' });
    const calList = await api('/api/v1/integrations/calendar/events', userA.token);
    assert.strictEqual(calList.status, 200);
    const calReq = await api('/api/v1/integrations/calendar/events', userA.token, {
      method: 'POST',
      body: JSON.stringify({
        taskId: task._id,
        startTime: new Date().toISOString(),
        endTime: new Date(Date.now() + 3600000).toISOString(),
      }),
    });
    assert.strictEqual(calReq.status, 202);
    const calApp = await api(`/api/v1/integrations/approvals/${calReq.data.data.approvalId}`, userA.token, {
      method: 'POST',
      body: JSON.stringify({ approvalToken: calReq.data.data.approvalToken, decision: 'approve' }),
    });
    assert.strictEqual(calApp.status, 200);
    console.log('✓ Google Drive, Sheets, and Calendar + Task integration verified (mocked APIs)');

    // 7. Controlled External API Anti-SSRF & HMAC Webhook verification
    const ssrfRes = await api('/api/v1/integrations/external', userA.token, {
      method: 'POST',
      body: JSON.stringify({
        provider: 'custom_api',
        displayName: 'Blocked SSRF',
        baseUrl: 'http://169.254.169.254',
      }),
    });
    assert.strictEqual(ssrfRes.status, 403);

    const extReg = await api('/api/v1/integrations/external', userA.token, {
      method: 'POST',
      body: JSON.stringify({
        provider: 'custom_api',
        displayName: 'Partner API',
        baseUrl: 'https://api.example.com',
        authType: 'bearer',
        apiSecret: 'secret_partner_tok',
      }),
    });
    assert.strictEqual(extReg.status, 201);
    const extCall = await api(`/api/v1/integrations/external/${extReg.data.data._id}/call`, userA.token, {
      method: 'POST',
      body: JSON.stringify({ method: 'GET', path: '/v1/ping' }),
    });
    assert.strictEqual(extCall.status, 200);
    assert.strictEqual(extCall.data.data.data.ok, true);

    const whReg = await api('/api/v1/integrations/external', userA.token, {
      method: 'POST',
      body: JSON.stringify({
        provider: 'webhook',
        displayName: 'GitHub Hook',
        authType: 'hmac',
        apiSecret: 'wh_hmac_secret_123',
      }),
    });
    assert.strictEqual(whReg.status, 201);
    const whId = whReg.data.data._id;
    const whBody = JSON.stringify({ event: 'push' });
    const badWh = await originalFetch(`${baseUrl}/api/v1/integrations/webhooks/${whId}/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-webhook-signature': 'deadbeef' },
      body: whBody,
    });
    assert.strictEqual(badWh.status, 401);

    const validSig = crypto.createHmac('sha256', 'wh_hmac_secret_123').update(whBody).digest('hex');
    const okWh = await originalFetch(`${baseUrl}/api/v1/integrations/webhooks/${whId}/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-webhook-signature': `sha256=${validSig}` },
      body: whBody,
    });
    assert.strictEqual(okWh.status, 200);
    console.log('✓ Anti-SSRF External API & HMAC-SHA256 Webhook verification verified');

    console.log('\n=== ALL PHASE 7 INTEGRATION & SECURITY TESTS PASSED ===\n');
  } finally {
    global.fetch = originalFetch;
    if (httpServer) httpServer.close();
    await mongoose.disconnect();
    if (mongod) await mongod.stop();
  }
}

runPhase7Tests().catch((err) => {
  console.error('PHASE 7 TESTS FAILED:', err);
  process.exit(1);
});
