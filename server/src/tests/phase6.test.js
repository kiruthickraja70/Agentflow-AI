const assert = require('assert');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { Server } = require('socket.io');
const { io: ioClient } = require('socket.io-client');

const FASTAPI_PORT = 8035;
const TEST_HMAC_SECRET = 'agentflow_test_hmac_secret_phase_6';

let httpServer;
let ioServer;
let mongod;
let fastApiProcess;
let baseUrl;

async function waitForFastApi(url, timeoutMs = 45000) {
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
  return { token: data.data.token, userId: data.data.user._id };
}

async function api(reqPath, token, options = {}) {
  const res = await fetch(`${baseUrl}${reqPath}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(options.headers || {}),
    },
  });
  return { status: res.status, data: await res.json() };
}

async function runPhase6Tests() {
  console.log('\n=== RUNNING PHASE 6 TASK & WORKFLOW INTEGRATION TESTS ===\n');

  let sockA;
  try {
    process.env.INTERNAL_API_SECRET = TEST_HMAC_SECRET;
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'agentflow_test_jwt_secret_6';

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
    const initSockets = require('../sockets');
    httpServer = http.createServer(app);
    ioServer = new Server(httpServer, { cors: { origin: '*' } });
    initSockets(ioServer);
    app.set('io', ioServer);

    await new Promise((resolve) => {
      httpServer.listen(0, () => {
        baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
        console.log(`✓ Express + Socket.IO server live at ${baseUrl}`);
        resolve();
      });
    });

    const userA = await registerUser('Alice Ops', 'alice.p6@example.com', 'Password123!');
    const userB = await registerUser('Bob Ops', 'bob.p6@example.com', 'Password123!');

    sockA = ioClient(baseUrl, { auth: { token: userA.token }, reconnection: false });
    await new Promise((r) => sockA.on('connect', r));
    const eventsA = [];
    sockA.on('task_created', (p) => eventsA.push({ type: 'task_created', p }));
    sockA.on('task_updated', (p) => eventsA.push({ type: 'task_updated', p }));
    sockA.on('notification_created', (p) => eventsA.push({ type: 'notification_created', p }));
    sockA.on('workflow_updated', (p) => eventsA.push({ type: 'workflow_updated', p }));

    // 1. Task CRUD + Overdue detection
    const pastDate = new Date(Date.now() - 86400000).toISOString();
    const t1Res = await api('/api/v1/tasks', userA.token, {
      method: 'POST',
      body: JSON.stringify({
        title: 'Diagnose MongoDB connection',
        description: 'Check mongodb database health on 27017',
        assignedAgent: 'IT Support Agent',
        priority: 'Critical',
        dueDate: pastDate,
      }),
    });
    assert.strictEqual(t1Res.status, 201);
    const t1Id = t1Res.data.data._id;
    assert.strictEqual(t1Res.data.data.isOverdue, true);
    assert.strictEqual(t1Res.data.data.isReady, true);

    const t2Res = await api('/api/v1/tasks', userA.token, {
      method: 'POST',
      body: JSON.stringify({
        title: 'Draft resolution summary',
        description: 'Draft email summary after DB check',
        assignedAgent: 'Email Agent',
        priority: 'High',
        dependencies: [t1Id],
      }),
    });
    assert.strictEqual(t2Res.status, 201);
    const t2Id = t2Res.data.data._id;
    assert.strictEqual(t2Res.data.data.isBlocked, true);
    assert.strictEqual(t2Res.data.data.isReady, false);
    console.log('✓ Task CRUD, overdue detection, and blocked status verified');

    // 2. Circular dependency prevention
    const circRes = await api(`/api/v1/tasks/${t1Id}`, userA.token, {
      method: 'PUT',
      body: JSON.stringify({ dependencies: [t2Id] }),
    });
    assert.strictEqual(circRes.status, 400);
    assert.ok(circRes.data.error.toLowerCase().includes('circular'));
    console.log('✓ Circular task dependency prevented (400)');

    // 3. Dependency-aware execution (blocked task rejected, then unblocked after prereq completes)
    const blockedExec = await api(`/api/v1/tasks/${t2Id}/execute`, userA.token, { method: 'POST' });
    assert.strictEqual(blockedExec.status, 400);

    const execT1 = await api(`/api/v1/tasks/${t1Id}/execute`, userA.token, { method: 'POST' });
    assert.strictEqual(execT1.status, 200);
    assert.strictEqual(execT1.data.data.task.status, 'Completed');

    const execT2 = await api(`/api/v1/tasks/${t2Id}/execute`, userA.token, { method: 'POST' });
    assert.strictEqual(execT2.status, 200);
    assert.strictEqual(execT2.data.data.task.status, 'Completed');
    console.log('✓ Dependency-aware task execution verified');

    // 4. Comments & cross-user isolation
    const commentRes = await api(`/api/v1/tasks/${t1Id}/comments`, userA.token, {
      method: 'POST',
      body: JSON.stringify({ text: 'Verified diagnostics passed.' }),
    });
    assert.strictEqual(commentRes.status, 201);
    assert.strictEqual(commentRes.data.data.comments.length, 1);

    const crossTask = await api(`/api/v1/tasks/${t1Id}`, userB.token);
    assert.strictEqual(crossTask.status, 404);
    console.log('✓ Task comments & cross-user isolation verified');

    // 5. Workflow templates, circular validation, conditional execution & approval gate
    const tplRes = await api('/api/v1/workflows/templates', userA.token);
    assert.strictEqual(tplRes.status, 200);
    assert.ok(tplRes.data.data.length >= 3);

    const badWf = await api('/api/v1/workflows', userA.token, {
      method: 'POST',
      body: JSON.stringify({
        name: 'Cyclic WF',
        steps: [
          { stepNumber: 1, name: 'S1', agent: 'IT Support Agent', action: 'Check', dependsOn: [2] },
          { stepNumber: 2, name: 'S2', agent: 'Email Agent', action: 'Draft', dependsOn: [1] },
        ],
      }),
    });
    assert.strictEqual(badWf.status, 400);

    const wfRes = await api('/api/v1/workflows', userA.token, {
      method: 'POST',
      body: JSON.stringify({
        name: 'DB Check + Approval Email',
        category: 'it_support',
        steps: [
          {
            stepNumber: 1,
            name: 'DB Probe',
            agent: 'IT Support Agent',
            action: 'Check mongodb database health',
            dependsOn: [],
            requiresApproval: false,
          },
          {
            stepNumber: 2,
            name: 'Conditional Skipped Step',
            agent: 'Career Agent',
            action: 'Evaluate resume',
            dependsOn: [1],
            condition: { enabled: true, field: 'runCareer', operator: 'equals', value: 'yes' },
          },
          {
            stepNumber: 3,
            name: 'Send Approval Email',
            agent: 'Email Agent',
            action: 'Send status email to client@acme.com',
            dependsOn: [1],
            requiresApproval: true,
          },
        ],
      }),
    });
    assert.strictEqual(wfRes.status, 201);
    const wfId = wfRes.data.data._id;

    const wfExec = await api(`/api/v1/workflows/${wfId}/execute?sync=true`, userA.token, {
      method: 'POST',
      body: JSON.stringify({ context: { runCareer: 'no' } }),
    });
    assert.strictEqual(wfExec.status, 200);
    const execId = wfExec.data.data.execution._id;
    assert.strictEqual(wfExec.data.data.execution.status, 'waiting_approval');

    // Approve pending step
    const chalRes = await api(`/api/v1/executions/${execId}/approval`, userA.token);
    const approveRes = await api(`/api/v1/executions/${execId}/approve?sync=true`, userA.token, {
      method: 'POST',
      body: JSON.stringify({
        approvalToken: chalRes.data.data.approvalToken,
        stepNumber: chalRes.data.data.stepNumber,
        toolName: chalRes.data.data.toolName,
        toolInput: chalRes.data.data.toolInput,
      }),
    });
    assert.strictEqual(approveRes.status, 200);
    assert.strictEqual(approveRes.data.data.status, 'completed');

    // Pause and resume on an async (sync=false) workflow execution
    const asyncWfExec = await api(`/api/v1/workflows/${wfId}/execute?sync=false`, userA.token, {
      method: 'POST',
      body: JSON.stringify({ context: { runCareer: 'no' } }),
    });
    assert.strictEqual(asyncWfExec.status, 200);
    const asyncExecId = asyncWfExec.data.data.execution._id;
    const pauseRes = await api(`/api/v1/executions/${asyncExecId}/pause`, userA.token, { method: 'POST' });
    assert.strictEqual(pauseRes.status, 200);
    const resumeRes = await api(`/api/v1/executions/${asyncExecId}/resume`, userA.token, { method: 'POST' });
    assert.strictEqual(resumeRes.status, 200);

    const histRes = await api(`/api/v1/workflows/${wfId}/history`, userA.token);
    assert.strictEqual(histRes.status, 200);
    assert.strictEqual(histRes.data.count, 2);
    console.log('✓ Workflow conditional execution, pause/resume, approval gate, and history verified');

    // 6. Notifications & overdue alerts
    const dlRes = await api('/api/v1/notifications/check-deadlines', userA.token, { method: 'POST' });
    assert.strictEqual(dlRes.status, 200);
    const notifRes = await api('/api/v1/notifications', userA.token);
    assert.strictEqual(notifRes.status, 200);
    assert.ok(notifRes.data.unreadCount >= 1);
    const firstNotifId = notifRes.data.notifications[0]._id;
    await api(`/api/v1/notifications/${firstNotifId}/read`, userA.token, { method: 'PATCH' });
    await api('/api/v1/notifications/read-all', userA.token, { method: 'PATCH' });
    const afterRead = await api('/api/v1/notifications', userA.token);
    assert.strictEqual(afterRead.data.unreadCount, 0);
    console.log('✓ Notifications, unread count, and mark-as-read verified');

    // 7. Analytics
    const anaRes = await api('/api/v1/analytics', userA.token);
    assert.strictEqual(anaRes.status, 200);
    assert.strictEqual(anaRes.data.data.tasks.total, 2);
    assert.strictEqual(anaRes.data.data.tasks.completed, 2);
    assert.ok(anaRes.data.data.agentActivity.length >= 2);
    console.log('✓ Real MongoDB analytics verified');

    // 8. Socket.IO events received
    await new Promise((r) => setTimeout(r, 200));
    assert.ok(eventsA.some((e) => e.type === 'task_created'));
    assert.ok(eventsA.some((e) => e.type === 'notification_created'));
    assert.ok(eventsA.some((e) => e.type === 'workflow_updated'));
    console.log('✓ Socket.IO real-time updates verified');

    // 9. Regression: stale default MongoDB step in a Career workflow ("peter1") must re-plan to Full Stack Developer workflow
    const peterWfRes = await api('/api/v1/workflows', userA.token, {
      method: 'POST',
      body: JSON.stringify({
        name: 'peter1',
        description: 'Full Stack Developer career-planning request and learning roadmap',
        category: 'career',
        steps: [
          {
            stepNumber: 1,
            name: 'Step 1',
            agent: 'IT Support Agent',
            action: 'Check mongodb database health',
            dependsOn: [],
            requiresApproval: false,
          },
        ],
      }),
    });
    assert.strictEqual(peterWfRes.status, 201, JSON.stringify(peterWfRes.data));
    const peterExecRes = await api(`/api/v1/workflows/${peterWfRes.data.data._id}/execute?sync=true`, userA.token, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    assert.strictEqual(peterExecRes.status, 200, JSON.stringify(peterExecRes.data));
    const peterExec = peterExecRes.data.data.execution;
    assert.strictEqual(peterExec.status, 'completed');
    const peterAgents = peterExec.stepResults.map((s) => s.agent);
    assert.deepStrictEqual(
      peterAgents,
      ['Planner Agent', 'Research Agent', 'Career Agent', 'Reporting Agent'],
      `Expected 4-step career workflow, got ${JSON.stringify(peterAgents)}`
    );
    assert.strictEqual(
      peterExec.stepResults.some((s) => s.toolName === 'diagnose_database_connection'),
      false,
      'Must NOT execute old MongoDB health-check task'
    );
    console.log('✓ Regression PASS: Workflow "peter1" re-planned to Planner -> Research -> Career -> Reporting (no stale MongoDB health check)');

    console.log('\n=== ALL PHASE 6 TESTS PASSED ===\n');
  } finally {
    if (sockA) sockA.disconnect();
    if (httpServer) httpServer.close();
    if (fastApiProcess) fastApiProcess.kill();
    await mongoose.disconnect();
    if (mongod) await mongod.stop();
  }
}

runPhase6Tests().catch((err) => {
  console.error('PHASE 6 TESTS FAILED:', err);
  process.exit(1);
});
