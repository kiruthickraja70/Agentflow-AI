const assert = require('assert');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const FASTAPI_PORT = 8034;
const TEST_HMAC_SECRET = 'agentflow_test_hmac_secret_phase_5';

let httpServer;
let mongod;
let fastApiProcess;
let baseUrl;

async function waitForFastApi(url, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${url}/health`);
      if (r.ok) return true;
    } catch (e) {}
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error('FastAPI did not start in time');
}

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

async function runPhase5IntegrationTests() {
  console.log('\n=== RUNNING PHASE 5 SPECIALIST AGENT INTEGRATION TESTS ===\n');

  try {
    process.env.INTERNAL_API_SECRET = TEST_HMAC_SECRET;
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'agentflow_test_jwt_secret_5';

    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
    console.log('✓ MongoDB test instance connected');

    const aiServiceDir = path.join(__dirname, '../../../ai-service');
    const pythonExe = path.join(aiServiceDir, 'venv/Scripts/python.exe');

    fastApiProcess = spawn(
      pythonExe,
      ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', String(FASTAPI_PORT)],
      {
        cwd: aiServiceDir,
        env: {
          ...process.env,
          PYTHONPATH: aiServiceDir,
          INTERNAL_API_SECRET: TEST_HMAC_SECRET,
          SMTP_HOST: '',
        },
      }
    );

    const fastApiUrl = `http://127.0.0.1:${FASTAPI_PORT}`;
    await waitForFastApi(fastApiUrl);
    process.env.AI_SERVICE_URL = fastApiUrl;
    console.log(`✓ Real FastAPI service live at ${fastApiUrl}`);

    const app = require('../app');
    const ExecutionLog = require('../models/ExecutionLog');
    const Integration = require('../models/Integration');
    const { encryptSecret } = require('../utils/credentialCrypto');
    httpServer = http.createServer(app);
    await new Promise((resolve) => {
      httpServer.listen(0, () => {
        baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
        console.log(`✓ Express server live at ${baseUrl}`);
        resolve();
      });
    });

    const userA = await registerUser('Alice Specialist', 'alice.spec@example.com', 'Password123!');

    // 1. GET /api/v1/agents
    const dirRes = await fetch(`${baseUrl}/api/v1/agents`, {
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    const dirData = await dirRes.json();
    assert.strictEqual(dirRes.status, 200);
    assert.strictEqual(dirData.count, 5);
    console.log('✓ Agent Directory returned all 5 specialists');

    // 2. Business Agent execution + MongoDB persistence
    const bizRes = await fetch(`${baseUrl}/api/v1/agents/execute`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.token}`,
      },
      body: JSON.stringify({
        task: 'Analyze Q1 CSV revenue',
        preferredAgent: 'Business Agent',
        context: { csv_content: 'month,revenue\nJan,12000\nFeb,18000' },
      }),
    });
    const bizData = await bizRes.json();
    assert.strictEqual(bizRes.status, 200, JSON.stringify(bizData));
    assert.strictEqual(bizData.data.execution.status, 'completed');
    assert.strictEqual(bizData.data.execution.stepResults[0].toolOutput.numeric_metrics.revenue.sum, 30000);
    const bizLogs = await ExecutionLog.find({ executionId: bizData.data.execution._id });
    assert.ok(bizLogs.length >= 2, 'Expected persisted ExecutionLog audit entries');
    console.log('✓ Business Agent CSV analysis & MongoDB audit logs verified');

    // 3. Career Agent execution
    const carRes = await fetch(`${baseUrl}/api/v1/agents/execute`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.token}`,
      },
      body: JSON.stringify({
        task: 'Evaluate my resume for AI Engineer',
        context: {
          target_role: 'AI Engineer',
          resume_text: 'Python FastAPI Docker developer building LangGraph agents.',
        },
      }),
    });
    const carData = await carRes.json();
    assert.strictEqual(carRes.status, 200);
    assert.strictEqual(carData.data.routed.agent_name, 'Career Agent');
    assert.strictEqual(carData.data.execution.status, 'completed');
    assert.ok(carData.data.execution.stepResults[0].toolOutput.interview_questions.length >= 2);
    console.log('✓ Career Agent auto-routing & resume analysis verified');

    // 4. IT Support Agent error debugging
    const itRes = await fetch(`${baseUrl}/api/v1/agents/execute`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.token}`,
      },
      body: JSON.stringify({
        task: 'Debug application timeout error',
        preferredAgent: 'IT Support Agent',
        context: { error_text: '504 DEADLINE_EXCEEDED timeout' },
      }),
    });
    const itData = await itRes.json();
    assert.strictEqual(itRes.status, 200);
    assert.strictEqual(itData.data.execution.status, 'completed');
    assert.strictEqual(itData.data.execution.stepResults[0].toolOutput.error_category, 'timeout_or_latency');
    console.log('✓ IT Support Agent debugging verified');

    // 5. Email Agent send requires human approval -> waiting_approval + cryptographic token approval
    const emailRes = await fetch(`${baseUrl}/api/v1/agents/execute`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.token}`,
      },
      body: JSON.stringify({
        task: 'Send status email to client',
        preferredAgent: 'Email Agent',
        context: { recipient: 'client@acme.com', subject: 'Incident Resolved' },
      }),
    });
    const emailData = await emailRes.json();
    assert.strictEqual(emailRes.status, 200);
    assert.strictEqual(emailData.data.execution.status, 'waiting_approval');
    const execId = emailData.data.execution._id;

    // Fetch pending approval challenge token & approve
    const chalRes = await fetch(`${baseUrl}/api/v1/executions/${execId}/approval`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    const chalData = await chalRes.json();
    assert.strictEqual(chalRes.status, 200, JSON.stringify(chalData));

    const approveRes = await fetch(`${baseUrl}/api/v1/executions/${execId}/approve?sync=true`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.token}`,
      },
      body: JSON.stringify({
        approvalToken: chalData.data.approvalToken,
        stepNumber: chalData.data.stepNumber,
        toolName: chalData.data.toolName,
        toolInput: chalData.data.toolInput,
      }),
    });
    const approveData = await approveRes.json();
    assert.strictEqual(approveRes.status, 200, JSON.stringify(approveData));
    assert.strictEqual(approveData.data.status, 'completed');
    assert.strictEqual(
      approveData.data.stepResults[0].toolOutput.status,
      'provider_not_configured'
    );
    console.log('✓ Email Agent approval gate + honest unconfigured SMTP handling verified');

    // 6. Email Agent read-only Gmail message listing (latest 5 messages, mocked Gmail API)
    process.env.CREDENTIAL_ENCRYPTION_KEY =
      process.env.CREDENTIAL_ENCRYPTION_KEY || 'agentflow_test_enc_key_32_chars_ok';
    await Integration.create({
      userId: userA.userId,
      provider: 'gmail',
      displayName: 'Gmail',
      status: 'connected',
      accountEmail: 'alice.gmail@example.com',
      encryptedAccessToken: encryptSecret('mock_gmail_access_tok_secret'),
      encryptedRefreshToken: encryptSecret('mock_gmail_refresh_tok_secret'),
      tokenExpiresAt: new Date(Date.now() + 3600 * 1000),
    });

    const origFetch = global.fetch;
    global.fetch = async (url, opts = {}) => {
      const u = String(url);
      if (u.startsWith('https://gmail.googleapis.com/gmail/v1/users/me/messages?')) {
        return new Response(
          JSON.stringify({
            messages: [{ id: 'm1' }, { id: 'm2' }, { id: 'm3' }, { id: 'm4' }, { id: 'm5' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (u.includes('https://gmail.googleapis.com/gmail/v1/users/me/messages/m')) {
        const msgId = u.split('/messages/')[1].split('?')[0];
        return new Response(
          JSON.stringify({
            id: msgId,
            threadId: `th_${msgId}`,
            snippet: `Snippet content for ${msgId}`,
            payload: {
              headers: [
                { name: 'From', value: `sender_${msgId}@example.com` },
                { name: 'Subject', value: `Subject ${msgId}` },
                { name: 'Date', value: 'Mon, 01 Dec 2026 10:00:00 +0000' },
              ],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return origFetch(url, opts);
    };

    try {
      const gmailAgentRes = await fetch(`${baseUrl}/api/v1/agents/execute`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userA.token}`,
        },
        body: JSON.stringify({
          task: 'Retrieve my latest 5 Gmail messages. Display sender, subject, received date and snippet. Do not send, delete, or modify.',
          preferredAgent: 'Email Agent',
        }),
      });
      const gmailAgentData = await gmailAgentRes.json();
      assert.strictEqual(gmailAgentRes.status, 200, JSON.stringify(gmailAgentData));
      assert.strictEqual(gmailAgentData.data.routed.tool_name, 'list_gmail_messages');
      assert.strictEqual(gmailAgentData.data.routed.requires_approval, false);
      assert.strictEqual(gmailAgentData.data.execution.status, 'completed');
      const out = gmailAgentData.data.execution.stepResults[0].toolOutput;
      assert.strictEqual(out.read_only, true);
      assert.strictEqual(out.count, 5);
      assert.strictEqual(out.messages.length, 5);
      assert.strictEqual(out.messages[0].from, 'sender_m1@example.com');
      assert.strictEqual(out.messages[0].subject, 'Subject m1');
      assert.strictEqual(out.messages[0].date, 'Mon, 01 Dec 2026 10:00:00 +0000');
      assert.strictEqual(out.messages[0].snippet, 'Snippet content for m1');
      assert.strictEqual(JSON.stringify(gmailAgentData).includes('mock_gmail_access_tok_secret'), false);
      console.log('✓ Email Agent read-only Gmail 5-message retrieval & token isolation verified');
    } finally {
      global.fetch = origFetch;
    }

    // 7. Document Agent read-only Google Drive 5-file listing (no Qdrant/Gemini calls)
    await Integration.create({
      userId: userA.userId,
      provider: 'google_drive',
      displayName: 'Google Drive',
      status: 'connected',
      accountEmail: 'alice.drive@example.com',
      encryptedAccessToken: encryptSecret('mock_drive_access_tok_secret'),
      encryptedRefreshToken: encryptSecret('mock_drive_refresh_tok_secret'),
      tokenExpiresAt: new Date(Date.now() + 3600 * 1000),
    });

    global.fetch = async (url, opts = {}) => {
      const u = String(url);
      if (u.startsWith('https://www.googleapis.com/drive/v3/files?')) {
        return new Response(
          JSON.stringify({
            files: [1, 2, 3, 4, 5].map((i) => ({
              id: `drv_${i}`,
              name: `Document_${i}.pdf`,
              mimeType: 'application/pdf',
              modifiedTime: '2026-12-01T12:00:00Z',
              owners: [{ displayName: 'Alice Drive', emailAddress: 'alice.drive@example.com' }],
            })),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return origFetch(url, opts);
    };

    try {
      const driveRes = await fetch(`${baseUrl}/api/v1/agents/execute`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userA.token}`,
        },
        body: JSON.stringify({
          task: 'list my latest 5 Google Drive files',
        }),
      });
      const driveData = await driveRes.json();
      assert.strictEqual(driveRes.status, 200, JSON.stringify(driveData));
      assert.strictEqual(driveData.data.routed.agent_name, 'Document Agent');
      assert.strictEqual(driveData.data.routed.tool_name, 'list_google_drive_files');
      assert.strictEqual(driveData.data.routed.requires_approval, false);
      assert.strictEqual(driveData.data.execution.status, 'completed');
      const dOut = driveData.data.execution.stepResults[0].toolOutput;
      assert.strictEqual(dOut.read_only, true);
      assert.strictEqual(dOut.count, 5);
      assert.strictEqual(dOut.files[0].id, 'drv_1');
      assert.strictEqual(dOut.files[0].name, 'Document_1.pdf');
      assert.strictEqual(dOut.files[0].mimeType, 'application/pdf');
      assert.strictEqual(dOut.files[0].modifiedTime, '2026-12-01T12:00:00Z');
      assert.strictEqual(dOut.files[0].owners[0].emailAddress, 'alice.drive@example.com');
      assert.strictEqual(JSON.stringify(driveData).includes('mock_drive_access_tok_secret'), false);
      console.log('✓ Document Agent read-only Google Drive 5-file listing & token isolation verified');
    } finally {
      global.fetch = origFetch;
    }

    // 8. Business Agent read-only Google Sheets 5-spreadsheet listing (mocked API + error handling)
    await Integration.create({
      userId: userA.userId,
      provider: 'google_sheets',
      displayName: 'Google Sheets',
      status: 'connected',
      accountEmail: 'alice.sheets@example.com',
      encryptedAccessToken: encryptSecret('mock_sheets_access_tok_secret'),
      encryptedRefreshToken: encryptSecret('mock_sheets_refresh_tok_secret'),
      tokenExpiresAt: new Date(Date.now() + 3600 * 1000),
    });

    global.fetch = async (url, opts = {}) => {
      const u = String(url);
      if (u.startsWith('https://www.googleapis.com/drive/v3/files?')) {
        return new Response(
          JSON.stringify({
            files: [1, 2, 3, 4, 5].map((i) => ({
              id: `sheet_${i}`,
              name: `KPI_Ledger_${i}`,
              mimeType: 'application/vnd.google-apps.spreadsheet',
              modifiedTime: '2026-12-01T14:00:00Z',
              owners: [{ displayName: 'Alice Sheets', emailAddress: 'alice.sheets@example.com' }],
            })),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return origFetch(url, opts);
    };

    try {
      const sheetsRes = await fetch(`${baseUrl}/api/v1/agents/execute`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userA.token}`,
        },
        body: JSON.stringify({
          task: 'list my latest 5 Google Sheets spreadsheets',
        }),
      });
      const sheetsData = await sheetsRes.json();
      assert.strictEqual(sheetsRes.status, 200, JSON.stringify(sheetsData));
      assert.strictEqual(sheetsData.data.routed.agent_name, 'Business Agent');
      assert.strictEqual(sheetsData.data.routed.tool_name, 'list_google_sheets');
      assert.strictEqual(sheetsData.data.routed.requires_approval, false);
      assert.strictEqual(sheetsData.data.execution.status, 'completed');
      const sOut = sheetsData.data.execution.stepResults[0].toolOutput;
      assert.strictEqual(sOut.read_only, true);
      assert.strictEqual(sOut.count, 5);
      assert.strictEqual(sOut.spreadsheets[0].id, 'sheet_1');
      assert.strictEqual(sOut.spreadsheets[0].name, 'KPI_Ledger_1');
      assert.strictEqual(sOut.spreadsheets[0].modifiedTime, '2026-12-01T14:00:00Z');
      assert.strictEqual(sOut.spreadsheets[0].owners[0].emailAddress, 'alice.sheets@example.com');
      assert.strictEqual(JSON.stringify(sheetsData).includes('mock_sheets_access_tok_secret'), false);
      console.log('✓ Business Agent read-only Google Sheets 5-spreadsheet listing & token isolation verified');

      // Regression: explicit Business Agent + csv_content must still route to list_google_sheets
      const exactPromptRes = await fetch(`${baseUrl}/api/v1/agents/execute`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userA.token}`,
        },
        body: JSON.stringify({
          task: 'Use list_google_sheets to list my latest 5 spreadsheets.',
          preferredAgent: 'Business Agent',
          context: { csv_content: 'month,revenue\nJan,1000' },
        }),
      });
      const exactPromptData = await exactPromptRes.json();
      assert.strictEqual(exactPromptRes.status, 200, JSON.stringify(exactPromptData));
      assert.strictEqual(exactPromptData.data.routed.tool_name, 'list_google_sheets');
      assert.strictEqual(exactPromptData.data.routed.requires_approval, false);
      assert.strictEqual(exactPromptData.data.execution.status, 'completed');
      console.log('✓ Business Agent read-only regression (explicit agent + csv_content) verified');
    } finally {
      global.fetch = origFetch;
    }

    // 9. Google Calendar read-only 5-event listing & token isolation
    await Integration.create({
      userId: userA.userId,
      provider: 'google_calendar',
      displayName: 'Google Calendar',
      status: 'connected',
      accountEmail: 'alice.calendar@example.com',
      encryptedAccessToken: encryptSecret('mock_calendar_access_tok_secret'),
      encryptedRefreshToken: encryptSecret('mock_calendar_refresh_tok_secret'),
      tokenExpiresAt: new Date(Date.now() + 3600 * 1000),
      scopes: ['https://www.googleapis.com/auth/calendar.readonly'],
    });

    const origFetchCal = global.fetch;
    global.fetch = async (url, opts = {}) => {
      if (String(url).startsWith('https://www.googleapis.com/calendar/v3/calendars/primary/events')) {
        return new Response(
          JSON.stringify({
            items: Array.from({ length: 5 }, (_, idx) => ({
              id: `evt_${idx + 1}`,
              summary: `Design Sync ${idx + 1}`,
              start: { dateTime: `2026-12-0${idx + 2}T10:00:00Z` },
              end: { dateTime: `2026-12-0${idx + 2}T10:30:00Z` },
              attendees: [{ email: 'team@example.com', displayName: 'Team', responseStatus: 'accepted' }],
              htmlLink: `https://calendar.google.com/event?eid=evt_${idx + 1}`,
              status: 'confirmed',
            })),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return origFetchCal(url, opts);
    };

    try {
      const calRes = await fetch(`${baseUrl}/api/v1/agents/execute`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userA.token}`,
        },
        body: JSON.stringify({
          task: 'List my next 5 upcoming Google Calendar events',
        }),
      });
      const calData = await calRes.json();
      assert.strictEqual(calRes.status, 200, JSON.stringify(calData));
      assert.strictEqual(calData.data.routed.agent_name, 'Email Agent');
      assert.strictEqual(calData.data.routed.tool_name, 'list_google_calendar_events');
      assert.strictEqual(calData.data.routed.requires_approval, false);
      assert.strictEqual(calData.data.execution.status, 'completed');
      const cOut = calData.data.execution.stepResults[0].toolOutput;
      assert.strictEqual(cOut.read_only, true);
      assert.strictEqual(cOut.count, 5);
      assert.strictEqual(cOut.events[0].id, 'evt_1');
      assert.strictEqual(cOut.events[0].title, 'Design Sync 1');
      assert.strictEqual(cOut.events[0].start, '2026-12-02T10:00:00Z');
      assert.strictEqual(cOut.events[0].end, '2026-12-02T10:30:00Z');
      assert.strictEqual(cOut.events[0].attendees[0].email, 'team@example.com');
      assert.strictEqual(cOut.events[0].htmlLink, 'https://calendar.google.com/event?eid=evt_1');
      assert.strictEqual(JSON.stringify(calData).includes('mock_calendar_access_tok_secret'), false);
      console.log('✓ Google Calendar read-only 5-event listing & token isolation verified');
    } finally {
      global.fetch = origFetchCal;
    }

    // 10. IT Support Agent system performance troubleshooting (read-only, no commands)
    const perfRes = await fetch(`${baseUrl}/api/v1/agents/execute`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.token}`,
      },
      body: JSON.stringify({
        task: 'My Windows laptop is running slowly. Analyze the possible causes and create a step-by-step troubleshooting plan. Do not execute any commands, delete files, change settings, or modify my system.',
      }),
    });
    const perfData = await perfRes.json();
    assert.strictEqual(perfRes.status, 200, JSON.stringify(perfData));
    assert.strictEqual(perfData.data.routed.agent_name, 'IT Support Agent');
    assert.strictEqual(perfData.data.routed.tool_name, 'diagnose_system_performance');
    assert.strictEqual(perfData.data.routed.requires_approval, false);
    assert.strictEqual(perfData.data.execution.status, 'completed');
    const pOut = perfData.data.execution.stepResults[0].toolOutput;
    assert.strictEqual(pOut.read_only, true);
    assert.strictEqual(pOut.commands_executed, false);
    assert.strictEqual(pOut.system_modified, false);
    assert.ok(Array.isArray(pOut.troubleshooting_plan) && pOut.troubleshooting_plan.length >= 3);
    console.log('✓ IT Support Agent read-only system performance troubleshooting verified');

    // 11. IT Support Agent network troubleshooting workflow (must NOT select diagnose_system_performance)
    const netRes = await fetch(`${baseUrl}/api/v1/agents/execute`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.token}`,
      },
      body: JSON.stringify({
        task: 'I have a simulated Wi-Fi connectivity problem on my Windows laptop. Create a network troubleshooting workflow. Identify possible DNS, router, network adapter and connectivity issues. Assign suitable specialist agents, provide validation criteria and generate a final report. This is a simulation only. Do not execute commands or modify my network.',
      }),
    });
    const netData = await netRes.json();
    assert.strictEqual(netRes.status, 200, JSON.stringify(netData));
    assert.strictEqual(netData.data.routed.agent_name, 'IT Support Agent');
    assert.strictEqual(netData.data.routed.tool_name, 'plan_network_troubleshooting');
    assert.strictEqual(netData.data.routed.requires_approval, false);
    assert.strictEqual(netData.data.execution.status, 'completed');
    const nOut = netData.data.execution.stepResults[0].toolOutput;
    assert.strictEqual(nOut.read_only, true);
    assert.strictEqual(nOut.commands_executed, false);
    assert.strictEqual(nOut.network_modified, false);
    assert.ok(Array.isArray(nOut.troubleshooting_stages) && nOut.troubleshooting_stages.length >= 3);
    console.log('✓ IT Support Agent read-only network troubleshooting workflow verified');

    console.log('\n=== ALL PHASE 5 SPECIALIST INTEGRATION TESTS PASSED ===\n');
  } finally {
    if (httpServer) httpServer.close();
    if (fastApiProcess) fastApiProcess.kill();
    await mongoose.disconnect();
    if (mongod) await mongod.stop();
  }
}

runPhase5IntegrationTests().catch((err) => {
  console.error('PHASE 5 INTEGRATION TESTS FAILED:', err);
  process.exit(1);
});
