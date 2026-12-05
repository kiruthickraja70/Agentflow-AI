const assert = require('assert');
const http = require('http');
const crypto = require('crypto');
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
const { signInternalRequest } = require('../utils/hmacSigner');

let httpServer;
let ioServer;
let mongod;
let fastApiProcess;
let baseUrl;
const FASTAPI_PORT = 8028;
const TEST_HMAC_SECRET = 'agentflow_test_hmac_secret_milestone_3_3';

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

async function runMilestone33Tests() {
  console.log('\n=== RUNNING MILESTONE 3.3 EXECUTION & SECURITY TESTS ===\n');

  try {
    process.env.INTERNAL_API_SECRET = TEST_HMAC_SECRET;
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
    console.log('✓ MongoDB test instance connected');

    // Start real FastAPI service with matching INTERNAL_API_SECRET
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
    console.log(`✓ Real FastAPI service live at ${fastApiUrl}`);

    // Start Express + Socket.IO server
    httpServer = http.createServer(app);
    ioServer = new Server(httpServer, { cors: { origin: '*' } });
    initSockets(ioServer);
    app.set('io', ioServer);

    await new Promise((resolve) => {
      httpServer.listen(0, () => {
        const port = httpServer.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        console.log(`✓ Express + Socket.IO server live at ${baseUrl}`);
        resolve();
      });
    });

    // Register User A and User B
    const regA = await apiReq('/api/v1/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name: 'Owner User', email: 'owner_m33@agentflow.ai', password: 'Password123!' }),
    });
    const tokenA = regA.data.data.token;
    const userAId = regA.data.data.user.id;

    const regB = await apiReq('/api/v1/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name: 'Other User', email: 'other_m33@agentflow.ai', password: 'Password123!' }),
    });
    const tokenB = regB.data.data.token;

    // Create Problem + Unapproved Plan
    const probRes = await apiReq('/api/v1/problems', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        title: 'Diagnose local port 8028 connectivity',
        description: 'Check socket connectivity on port 8000 and query MongoDB troubleshooting docs.',
        category: 'it_support',
        priority: 'high',
      }),
    });
    const problemId = probRes.data.data._id;

    const unapprovedPlan = await ExecutionPlan.create({
      problemId,
      userId: userAId,
      planId: 'plan_m33_1',
      selectedAgents: ['IT Support Agent'],
      steps: [
        {
          stepNumber: 1,
          agent: 'IT Support Agent',
          action: 'Probe local socket on port 8000',
          description: 'Check port 8000',
          dependsOn: [],
          requiresApproval: false,
        },
        {
          stepNumber: 2,
          agent: 'IT Support Agent',
          action: 'Query MongoDB troubleshooting guide',
          description: 'Fetch grounded citations',
          dependsOn: [1],
          requiresApproval: false,
        },
      ],
      isApproved: false,
      status: 'draft',
    });
    await Problem.updateOne({ _id: problemId }, { $set: { executionPlanId: unapprovedPlan._id, status: 'planned' } });

    // TEST 1: Reject executing an unapproved plan
    console.log('\nTest 1: Reject Unapproved Plan Execution');
    const unapprovedExec = await apiReq(`/api/v1/problems/${problemId}/execute`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.strictEqual(unapprovedExec.status, 400);
    assert.ok(unapprovedExec.data.error.includes('must be approved'));
    console.log('✓ PASS: Unapproved plan execution rejected with 400');

    // Approve plan
    await apiReq(`/api/v1/problems/${problemId}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
    });

    // TEST 2: Execute Approved Plan & Persist Step Results + Final Report
    console.log('\nTest 2: Execute Approved Plan via Real FastAPI & Persist Results');
    const execRes = await apiReq(`/api/v1/problems/${problemId}/execute?sync=true`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.strictEqual(execRes.status, 202);
    const execution = execRes.data.data;
    assert.strictEqual(execution.status, 'completed');
    assert.strictEqual(execution.stepResults.length, 2);
    assert.strictEqual(execution.stepResults[0].status, 'passed');
    assert.strictEqual(execution.stepResults[1].status, 'passed');
    assert.ok(execution.finalReport.summary);
    const executionId = execution._id;
    console.log(`✓ PASS: Execution ${executionId} completed with 2 persisted step results and final report`);

    // TEST 3: Retrieve Execution & Timeline
    console.log('\nTest 3: Get Execution & Event Timeline');
    const getExec = await apiReq(`/api/v1/executions/${executionId}`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.strictEqual(getExec.status, 200);
    const getTimeline = await apiReq(`/api/v1/executions/${executionId}/timeline`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.strictEqual(getTimeline.status, 200);
    assert.ok(getTimeline.data.data.length >= 4);
    console.log(`✓ PASS: Retrieved execution and ${getTimeline.data.data.length} timeline audit events`);

    // TEST 4: User Ownership Enforcement
    console.log('\nTest 4: User Ownership Enforcement');
    const otherAccess = await apiReq(`/api/v1/executions/${executionId}`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.strictEqual(otherAccess.status, 404);
    console.log('✓ PASS: Non-owner User B blocked from accessing User A execution');

    // TEST 5: Duplicate Execution Prevention
    console.log('\nTest 5: Duplicate Active Execution Prevention');
    const activeExec = await Execution.create({
      problemId,
      userId: userAId,
      planId: unapprovedPlan._id,
      status: 'running',
      totalSteps: 2,
    });
    const dupRes = await apiReq(`/api/v1/problems/${problemId}/execute`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.strictEqual(dupRes.status, 409);
    await Execution.deleteOne({ _id: activeExec._id });
    console.log('✓ PASS: Duplicate active execution rejected with 409');

    // TEST 6: HMAC Security Tests (Valid, Tampered Body, Expired Timestamp, Nonce Replay)
    console.log('\nTest 6: HMAC-SHA256 Inter-Service Security (Live FastAPI)');
    const aiPath = '/api/v1/ai/generate-report';
    const validBody = JSON.stringify({
      execution_id: executionId,
      problem_id: problemId,
      engine_status: 'COMPLETED',
      step_results: [],
    });
    const validHeaders = signInternalRequest('POST', aiPath, validBody);

    // 6a: Valid HMAC request succeeds
    const hmacOk = await fetch(`${fastApiUrl}${aiPath}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...validHeaders },
      body: validBody,
    });
    assert.strictEqual(hmacOk.status, 200);

    // 6b: Nonce replay rejected (401)
    const hmacReplay = await fetch(`${fastApiUrl}${aiPath}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...validHeaders },
      body: validBody,
    });
    assert.strictEqual(hmacReplay.status, 401);

    // 6c: Tampered body rejected (403)
    const freshHeaders = signInternalRequest('POST', aiPath, validBody);
    const hmacTampered = await fetch(`${fastApiUrl}${aiPath}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...freshHeaders },
      body: validBody.replace('COMPLETED', 'TAMPERED'),
    });
    assert.strictEqual(hmacTampered.status, 403);

    // 6d: Expired timestamp rejected (401)
    const oldTs = String(Math.floor(Date.now() / 1000) - 600);
    const oldNonce = crypto.randomBytes(16).toString('hex');
    const bodyHash = crypto.createHash('sha256').update(validBody).digest('hex');
    const oldSig = crypto
      .createHmac('sha256', TEST_HMAC_SECRET)
      .update(`${oldTs}:${oldNonce}:POST:${aiPath}:${bodyHash}`)
      .digest('hex');
    const hmacExpired = await fetch(`${fastApiUrl}${aiPath}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-internal-timestamp': oldTs,
        'x-internal-nonce': oldNonce,
        'x-internal-signature': oldSig,
      },
      body: validBody,
    });
    assert.strictEqual(hmacExpired.status, 401);
    console.log('✓ PASS: Live FastAPI verified valid HMAC, rejected nonce replay (401), tampered body (403), and expired timestamp (401)');

    // TEST 7: Socket.IO Authorization & Live Room Events
    console.log('\nTest 7: Socket.IO JWT & Execution Room Ownership Authorization');
    // 7a: Unauthenticated socket rejected
    await new Promise((resolve, reject) => {
      const badSock = ioClient(baseUrl, { reconnection: false });
      badSock.on('connect_error', (err) => {
        assert.ok(err.message.includes('Authentication error'));
        badSock.close();
        resolve();
      });
      badSock.on('connect', () => reject(new Error('Unauthenticated socket should not connect')));
    });

    // 7b: User B rejected from joining User A's execution room
    await new Promise((resolve, reject) => {
      const sockB = ioClient(baseUrl, { auth: { token: tokenB }, reconnection: false });
      sockB.on('connect', () => {
        sockB.emit('join_execution', executionId);
      });
      sockB.on('execution_error', (payload) => {
        assert.ok(payload.error.includes('Unauthorized'));
        sockB.close();
        resolve();
      });
      sockB.on('joined_execution', () => reject(new Error('User B should not join User A room')));
    });

    // 7c: User A joins own execution room and receives live events
    const receivedEvents = [];
    const sockA = ioClient(baseUrl, { auth: { token: tokenA }, reconnection: false });
    await new Promise((resolve) => {
      sockA.on('connect', () => sockA.emit('join_execution', executionId));
      sockA.on('joined_execution', () => resolve());
    });
    sockA.on('execution_paused', () => receivedEvents.push('execution_paused'));

    // Trigger pause/resume lifecycle on a new running execution
    const execLifecycle = await Execution.create({
      problemId,
      userId: userAId,
      planId: unapprovedPlan._id,
      status: 'running',
      totalSteps: 2,
    });
    await new Promise((resolve) => {
      sockA.emit('join_execution', execLifecycle._id.toString());
      sockA.once('joined_execution', resolve);
    });
    await apiReq(`/api/v1/executions/${execLifecycle._id}/pause`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    await new Promise((r) => setTimeout(r, 150));
    assert.ok(receivedEvents.includes('execution_paused'));
    sockA.close();
    await Execution.deleteOne({ _id: execLifecycle._id });
    console.log('✓ PASS: Socket.IO blocked unauthenticated/non-owner access and streamed execution_paused to owner');

    // TEST 8: Durable Execution Recovery & Idempotency + Uncertain Outcome Handling
    console.log('\nTest 8: Durable Crash Recovery, Idempotency & Uncertain Outcome Protection');
    // 8a: Step 1 already succeeded (idempotent), Step 2 not started -> resumes at Step 2 without duplicating Step 1
    const key1 = executionService.computeStepIdempotencyKey('placeholder', 1, unapprovedPlan.steps[0].action);
    const interruptedExec = await Execution.create({
      problemId,
      userId: userAId,
      planId: unapprovedPlan._id,
      status: 'running',
      currentStepIndex: 1,
      totalSteps: 2,
      activeLock: { locked: true, lockedAt: new Date(), lockOwner: 'crashed_pid' },
      stepResults: [
        {
          stepNumber: 1,
          agent: 'IT Support Agent',
          action: unapprovedPlan.steps[0].action,
          toolName: 'probe_network_socket',
          status: 'passed',
          validationStatus: 'PASSED',
        },
      ],
    });
    await executionService.recoverInterruptedExecutions(ioServer);
    const recovered = await Execution.findById(interruptedExec._id);
    assert.strictEqual(recovered.status, 'completed');
    assert.strictEqual(recovered.stepResults.length, 2); // Step 1 was NOT duplicated!
    assert.strictEqual(recovered.stepResults[1].stepNumber, 2);

    // 8b: Interrupted state-mutating tool marked 'invoking' -> becomes outcome_unknown and NOT blindly repeated
    const mutatingKey = executionService.computeStepIdempotencyKey(
      'mut_exec',
      1,
      unapprovedPlan.steps[0].action
    );
    const mutatingExec = await Execution.create({
      problemId,
      userId: userAId,
      planId: unapprovedPlan._id,
      status: 'running',
      currentStepIndex: 0,
      totalSteps: 2,
    });
    const exactMutKey = executionService.computeStepIdempotencyKey(
      mutatingExec._id.toString(),
      1,
      unapprovedPlan.steps[0].action
    );
    mutatingExec.toolInvocations.push({
      idempotencyKey: exactMutKey,
      stepNumber: 1,
      toolName: 'send_email_message',
      isStateMutating: true,
      state: 'invoking',
    });
    await mutatingExec.save();

    await executionService.recoverInterruptedExecutions(ioServer);
    const recoveredMut = await Execution.findById(mutatingExec._id);
    assert.strictEqual(recoveredMut.status, 'failed');
    assert.strictEqual(recoveredMut.toolInvocations[0].state, 'outcome_unknown');
    assert.strictEqual(recoveredMut.stepResults[0].errorCategory, 'OUTCOME_UNKNOWN');
    console.log('✓ PASS: Startup recovery resumed safely without duplicating Step 1 and halted uncertain state-mutating tool');

    // TEST 9: FastAPI Connection Failure Handling
    console.log('\nTest 9: FastAPI Connection Failure Handling');
    process.env.AI_SERVICE_URL = 'http://127.0.0.1:59998';
    const failExec = await apiReq(`/api/v1/problems/${problemId}/execute?sync=true`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.strictEqual(failExec.status, 202);
    assert.strictEqual(failExec.data.data.status, 'failed');
    assert.strictEqual(failExec.data.data.stepResults[0].errorCategory, 'API_FAILURE');
    console.log('✓ PASS: FastAPI connection failure handled gracefully and recorded in Execution');

    console.log('\n=======================================================');
    console.log('ALL MILESTONE 3.3 EXECUTION & SECURITY TESTS PASSED!');
    console.log('=======================================================\n');
  } catch (err) {
    console.error('\nFAILED MILESTONE 3.3 TEST:', err);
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

runMilestone33Tests();
