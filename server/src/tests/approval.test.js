const assert = require('assert');
const http = require('http');
const { spawn } = require('child_process');
const path = require('path');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { Server } = require('socket.io');
const { io: ioClient } = require('socket.io-client');

const app = require('../app');
const initSockets = require('../sockets');
const Problem = require('../models/Problem');
const ExecutionPlan = require('../models/ExecutionPlan');
const Execution = require('../models/Execution');
const ExecutionLog = require('../models/ExecutionLog');
const executionService = require('../services/executionService');

let httpServer;
let ioServer;
let mongod;
let fastApiProcess;
let baseUrl;
const FASTAPI_PORT = 8038;
const TEST_HMAC_SECRET = 'agentflow_test_hmac_secret_milestone_3_4';

async function apiReq(reqPath, options = {}) {
  const res = await fetch(`${baseUrl}${reqPath}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const data = await res.json();
  return { status: res.status, data };
}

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

async function setupSensitiveProblemAndExecute(userId, token, titleSuffix) {
  const probRes = await apiReq('/api/v1/problems', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      title: `Sensitive Email Workflow ${titleSuffix}`,
      description: 'Draft email and send external email to ops@acme.com requiring approval.',
      category: 'email_task',
      priority: 'medium',
    }),
  });
  const problemId = probRes.data.data._id;

  const plan = await ExecutionPlan.create({
    problemId,
    userId,
    planId: `plan_m34_${Date.now()}_${Math.random()}`,
    selectedAgents: ['Email Agent'],
    steps: [
      {
        stepNumber: 1,
        agent: 'Email Agent',
        action: 'Draft email response',
        description: 'Safe draft step',
        dependsOn: [],
        requiresApproval: false,
      },
      {
        stepNumber: 2,
        agent: 'Email Agent',
        action: 'Send external email communication',
        description: 'Sensitive action requiring operator approval',
        dependsOn: [1],
        requiresApproval: true,
        approvalReason: 'External email dispatch requires explicit operator authorization.',
      },
    ],
    isApproved: true,
    status: 'approved',
  });
  await Problem.updateOne({ _id: problemId }, { $set: { executionPlanId: plan._id, status: 'planned' } });

  const execRes = await apiReq(`/api/v1/problems/${problemId}/execute?sync=true`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.strictEqual(execRes.status, 202);
  assert.strictEqual(execRes.data.data.status, 'waiting_approval');

  const approvalRes = await apiReq(`/api/v1/executions/${execRes.data.data._id}/approval`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.strictEqual(approvalRes.status, 200);
  assert.ok(approvalRes.data.data.approvalToken, 'One-time approvalToken must be returned once');
  assert.ok(approvalRes.data.data.requestingAgent, 'requestingAgent must be included');
  assert.ok(approvalRes.data.data.riskLevel, 'riskLevel must be included');
  assert.ok(approvalRes.data.data.affectedResource, 'affectedResource must be included');

  // Verify second GET /:id/approval does NOT return raw token again
  const secondGet = await apiReq(`/api/v1/executions/${execRes.data.data._id}/approval`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.strictEqual(secondGet.status, 200);
  assert.strictEqual(secondGet.data.data.approvalToken, undefined, 'Raw token must only be returned once');

  return {
    problemId,
    executionId: execRes.data.data._id,
    approval: approvalRes.data.data,
  };
}

async function runMilestone34Tests() {
  console.log('\n=== RUNNING MILESTONE 3.4 CRYPTOGRAPHIC APPROVAL GATE TESTS ===\n');

  try {
    process.env.INTERNAL_API_SECRET = TEST_HMAC_SECRET;
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());

    const pythonExe = path.join(__dirname, '../../../ai-service/venv/Scripts/python.exe');
    fastApiProcess = spawn(
      pythonExe,
      ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', String(FASTAPI_PORT)],
      {
        cwd: path.join(__dirname, '../../../ai-service'),
        env: {
          ...process.env,
          PYTHONPATH: path.join(__dirname, '../../../ai-service'),
          AI_SERVICE_PORT: String(FASTAPI_PORT),
          INTERNAL_API_SECRET: TEST_HMAC_SECRET,
        },
      }
    );
    const fastApiUrl = `http://127.0.0.1:${FASTAPI_PORT}`;
    await waitForFastApi(fastApiUrl);
    process.env.AI_SERVICE_URL = fastApiUrl;

    httpServer = http.createServer(app);
    ioServer = new Server(httpServer, { cors: { origin: '*' } });
    initSockets(ioServer);
    app.set('io', ioServer);

    await new Promise((resolve) => {
      httpServer.listen(0, () => {
        baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
        resolve();
      });
    });

    const regA = await apiReq('/api/v1/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name: 'Owner A', email: 'owner_m34@agentflow.ai', password: 'Password123!' }),
    });
    const tokenA = regA.data.data.token;
    const userAId = regA.data.data.user.id;

    const regB = await apiReq('/api/v1/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name: 'Attacker B', email: 'other_m34@agentflow.ai', password: 'Password123!' }),
    });
    const tokenB = regB.data.data.token;

    // 1. VALID APPROVAL & RAW TOKEN NEVER IN DB & SOCKET.IO AUTHORIZATION (Tests 1, 17)
    const sockA = ioClient(baseUrl, { auth: { token: tokenA }, reconnection: false });
    const sockB = ioClient(baseUrl, { auth: { token: tokenB }, reconnection: false });
    await Promise.all([
      new Promise((r) => sockA.on('connect', r)),
      new Promise((r) => sockB.on('connect', r)),
    ]);

    const ownerEvents = [];
    const attackerEvents = [];
    sockA.on('approval_required', (p) => ownerEvents.push({ type: 'approval_required', p }));
    sockA.on('approval_granted', (p) => ownerEvents.push({ type: 'approval_granted', p }));
    sockB.on('approval_required', (p) => attackerEvents.push({ type: 'approval_required', p }));
    sockB.on('approval_granted', (p) => attackerEvents.push({ type: 'approval_granted', p }));

    const run1 = await setupSensitiveProblemAndExecute(userAId, tokenA, 'Run1');

    // Join owner to execution room
    await new Promise((r) => {
      sockA.emit('join_execution', run1.executionId);
      sockA.once('joined_execution', r);
    });

    // Verify raw token is NOT stored in MongoDB
    const dbExec1 = await Execution.findById(run1.executionId).lean();
    assert.ok(dbExec1.pendingApproval.tokenHash);
    assert.strictEqual(JSON.stringify(dbExec1).includes(run1.approval.approvalToken), false, 'Raw token must NEVER be in MongoDB');

    const approve1 = await apiReq(`/api/v1/executions/${run1.executionId}/approve?sync=true`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        approvalToken: run1.approval.approvalToken,
        stepNumber: run1.approval.stepNumber,
        toolName: run1.approval.toolName,
        toolInput: run1.approval.toolInput,
      }),
    });
    assert.strictEqual(approve1.status, 200);
    assert.strictEqual(approve1.data.data.status, 'completed');
    assert.strictEqual(approve1.data.data.pendingApproval.status, 'approved');
    assert.strictEqual(approve1.data.data.pendingApproval.isConsumed, true);
    assert.strictEqual(approve1.data.data.stepResults[1].dryRun, true);
    await new Promise((r) => setTimeout(r, 100));
    assert.ok(ownerEvents.some((e) => e.type === 'approval_granted' && !e.p.approvalToken));
    assert.strictEqual(attackerEvents.length, 0, 'Other user must NEVER receive owner approval events');
    console.log('✓ Test 1 & 17 PASS: Valid approval resumed & completed in dry-run; Socket.IO owner-only delivery verified');

    // 2. TOKEN REPLAY / DUPLICATE APPROVAL & REJECTION AFTER APPROVAL (Tests 5, 12, 14)
    const replayRes = await apiReq(`/api/v1/executions/${run1.executionId}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        approvalToken: run1.approval.approvalToken,
        stepNumber: run1.approval.stepNumber,
        toolName: run1.approval.toolName,
        toolInput: run1.approval.toolInput,
      }),
    });
    assert.strictEqual(replayRes.status, 409);

    const rejectAfterApprove = await apiReq(`/api/v1/executions/${run1.executionId}/reject`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ stepNumber: 2, reason: 'Too late' }),
    });
    assert.strictEqual(rejectAfterApprove.status, 409);
    console.log('✓ Test 5, 12 & 14 PASS: Token replay, duplicate approval, and rejection after approval rejected (409)');

    // 3. VALID REJECTION & APPROVAL AFTER REJECTION (Tests 2, 13)
    const run2 = await setupSensitiveProblemAndExecute(userAId, tokenA, 'Run2');
    const rejectRes = await apiReq(`/api/v1/executions/${run2.executionId}/reject`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ stepNumber: 2, reason: 'Recipient not verified' }),
    });
    assert.strictEqual(rejectRes.status, 200);
    assert.strictEqual(rejectRes.data.data.status, 'failed');
    assert.strictEqual(rejectRes.data.data.pendingApproval.status, 'rejected');

    const approveAfterReject = await apiReq(`/api/v1/executions/${run2.executionId}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        approvalToken: run2.approval.approvalToken,
        stepNumber: run2.approval.stepNumber,
        toolName: run2.approval.toolName,
        toolInput: run2.approval.toolInput,
      }),
    });
    assert.strictEqual(approveAfterReject.status, 409);
    console.log('✓ Test 2 & 13 PASS: Valid rejection halted execution; approval after rejection blocked (409)');

    // 4. TAMPERING, WRONG USER, WRONG EXECUTION, WRONG STEP, INVALID TOKEN (Tests 4, 6, 7, 8, 9, 10)
    const run3 = await setupSensitiveProblemAndExecute(userAId, tokenA, 'Run3');
    const run4 = await setupSensitiveProblemAndExecute(userAId, tokenA, 'Run4');

    // Test 6: Different user
    const diffUserGet = await apiReq(`/api/v1/executions/${run3.executionId}/approval`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.strictEqual(diffUserGet.status, 404);
    const diffUserApprove = await apiReq(`/api/v1/executions/${run3.executionId}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenB}` },
      body: JSON.stringify({
        approvalToken: run3.approval.approvalToken,
        stepNumber: run3.approval.stepNumber,
        toolName: run3.approval.toolName,
        toolInput: run3.approval.toolInput,
      }),
    });
    assert.strictEqual(diffUserApprove.status, 404);

    // Test 4: Invalid token
    const badTokenRes = await apiReq(`/api/v1/executions/${run3.executionId}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        approvalToken: 'f'.repeat(64),
        stepNumber: run3.approval.stepNumber,
        toolName: run3.approval.toolName,
        toolInput: run3.approval.toolInput,
      }),
    });
    assert.strictEqual(badTokenRes.status, 403);

    // Test 4b: Empty approval token rejected (400 validation or 403)
    const emptyTokenRes = await apiReq(`/api/v1/executions/${run3.executionId}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        approvalToken: '',
        stepNumber: run3.approval.stepNumber,
        toolName: run3.approval.toolName,
        toolInput: run3.approval.toolInput,
      }),
    });
    assert.ok(emptyTokenRes.status === 400 || emptyTokenRes.status === 403);

    // Test 7: Different execution (token from run4 used on run3)
    const diffExecRes = await apiReq(`/api/v1/executions/${run3.executionId}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        approvalToken: run4.approval.approvalToken,
        stepNumber: run3.approval.stepNumber,
        toolName: run3.approval.toolName,
        toolInput: run3.approval.toolInput,
      }),
    });
    assert.strictEqual(diffExecRes.status, 403);

    // Test 8: Different step
    const diffStepRes = await apiReq(`/api/v1/executions/${run3.executionId}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        approvalToken: run3.approval.approvalToken,
        stepNumber: 99,
        toolName: run3.approval.toolName,
        toolInput: run3.approval.toolInput,
      }),
    });
    assert.strictEqual(diffStepRes.status, 403);

    // Test 9: Parameter tampering
    const tamperedParamsRes = await apiReq(`/api/v1/executions/${run3.executionId}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        approvalToken: run3.approval.approvalToken,
        stepNumber: run3.approval.stepNumber,
        toolName: run3.approval.toolName,
        toolInput: { ...run3.approval.toolInput, recipient: 'attacker@evil.com' },
      }),
    });
    assert.strictEqual(tamperedParamsRes.status, 403);

    // Test 10: Tool-name tampering
    const tamperedToolRes = await apiReq(`/api/v1/executions/${run3.executionId}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        approvalToken: run3.approval.approvalToken,
        stepNumber: run3.approval.stepNumber,
        toolName: 'restart_local_service',
        toolInput: run3.approval.toolInput,
      }),
    });
    assert.strictEqual(tamperedToolRes.status, 403);
    console.log('✓ Test 4, 6, 7, 8, 9 & 10 PASS: Cross-user, invalid token, cross-execution, wrong step, param & tool tampering rejected');

    // 5. CONCURRENT APPROVAL REQUESTS (Test 11)
    const concurrentResults = await Promise.all(
      Array.from({ length: 5 }).map(() =>
        apiReq(`/api/v1/executions/${run3.executionId}/approve?sync=true`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${tokenA}` },
          body: JSON.stringify({
            approvalToken: run3.approval.approvalToken,
            stepNumber: run3.approval.stepNumber,
            toolName: run3.approval.toolName,
            toolInput: run3.approval.toolInput,
          }),
        })
      )
    );
    const successes = concurrentResults.filter((r) => r.status === 200);
    const conflicts = concurrentResults.filter((r) => r.status === 409);
    assert.strictEqual(successes.length, 1, 'Exactly ONE concurrent approval must succeed');
    assert.strictEqual(conflicts.length, 4, 'All other concurrent requests must fail with 409');
    console.log('✓ Test 11 PASS: Atomic MongoDB consumption allowed 1 of 5 concurrent approvals (4 rejected with 409)');

    // 6. EXPIRED TOKEN & CHALLENGE EXPIRY (Tests 3, 15)
    await Execution.updateOne(
      { _id: run4.executionId },
      { $set: { 'pendingApproval.expiresAt': new Date(Date.now() - 1000) } }
    );
    const expiredRes = await apiReq(`/api/v1/executions/${run4.executionId}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        approvalToken: run4.approval.approvalToken,
        stepNumber: run4.approval.stepNumber,
        toolName: run4.approval.toolName,
        toolInput: run4.approval.toolInput,
      }),
    });
    assert.strictEqual(expiredRes.status, 410);
    const expiredDb = await Execution.findById(run4.executionId);
    assert.strictEqual(expiredDb.pendingApproval.status, 'expired');
    assert.strictEqual(expiredDb.status, 'failed');
    console.log('✓ Test 3 & 15 PASS: Expired approval challenge rejected with 410 and marked expired');

    // 7. SERVER RESTART & APPROVAL RECOVERY SAFETY (Test 16)
    const run5 = await setupSensitiveProblemAndExecute(userAId, tokenA, 'Run5');
    // Simulate expired challenge before restart
    await Execution.updateOne(
      { _id: run5.executionId },
      { $set: { 'pendingApproval.expiresAt': new Date(Date.now() - 5000) } }
    );
    await executionService.recoverInterruptedExecutions(ioServer);
    const recoveredRun5 = await Execution.findById(run5.executionId);
    assert.strictEqual(recoveredRun5.pendingApproval.status, 'expired');
    assert.strictEqual(recoveredRun5.status, 'failed');

    // Verify already-approved + already-succeeded mutating invocation is NOT repeated on recovery
    await Execution.updateOne({ _id: run1.executionId }, { $set: { status: 'running' } });
    await executionService.recoverInterruptedExecutions(ioServer);
    const recoveredRun1 = await Execution.findById(run1.executionId);
    assert.strictEqual(recoveredRun1.status, 'completed');
    assert.strictEqual(recoveredRun1.stepResults.length, 2, 'Approved step must not duplicate on recovery');

    // Simulate non-expired waiting_approval across server restart: must NOT accidentally authorize or execute
    const runRestartPending = await setupSensitiveProblemAndExecute(userAId, tokenA, 'RunRestartPending');
    await executionService.recoverInterruptedExecutions(ioServer);
    const recoveredPending = await Execution.findById(runRestartPending.executionId);
    assert.strictEqual(recoveredPending.status, 'waiting_approval');
    assert.strictEqual(recoveredPending.pendingApproval.status, 'pending');
    assert.strictEqual(recoveredPending.pendingApproval.isConsumed, false);

    // Verify audit logs recorded all approval lifecycle events
    const auditLogs = await ExecutionLog.find({
      eventType: {
        $in: [
          'APPROVAL_REQUIRED',
          'APPROVAL_GRANTED',
          'APPROVAL_REJECTED',
          'APPROVAL_EXPIRED',
          'APPROVAL_INVALID_ATTEMPT',
          'APPROVAL_DUPLICATE_ATTEMPT',
        ],
      },
    });
    const distinctEventTypes = new Set(auditLogs.map((l) => l.eventType));
    assert.strictEqual(distinctEventTypes.size, 6, 'All 6 approval audit event types must be recorded');
    console.log('✓ Test 16 PASS: Restart recovery enforces expiry, prevents duplicate mutating execution, and logs all 6 audit types');

    sockA.close();
    sockB.close();

    console.log('\n=============================================================');
    console.log('ALL 17 MILESTONE 3.4 CRYPTOGRAPHIC APPROVAL TESTS PASSED!');
    console.log('=============================================================\n');
  } catch (err) {
    console.error('\nFAILED MILESTONE 3.4 TEST:', err);
    process.exitCode = 1;
  } finally {
    if (ioServer) ioServer.close();
    if (httpServer) httpServer.close();
    if (fastApiProcess) fastApiProcess.kill();
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
    if (mongod) await mongod.stop();
    process.exit(process.exitCode || 0);
  }
}

runMilestone34Tests();
