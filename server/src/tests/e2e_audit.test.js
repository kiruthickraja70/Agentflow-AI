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
const FASTAPI_PORT = 8042;
const TEST_HMAC_SECRET = 'agentflow_e2e_audit_hmac_secret_2026';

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

async function runE2EAudit() {
  console.log('\n=== RUNNING END-TO-END INTEGRATION AUDIT (SCENARIOS A–J) ===\n');

  try {
    process.env.INTERNAL_API_SECRET = TEST_HMAC_SECRET;
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
    console.log('✓ MongoDB test instance connected');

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
    console.log(`✓ Express + Socket.IO server live at ${baseUrl}`);

    // Register User A & User B
    const regA = await apiReq('/api/v1/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name: 'Audit User A', email: 'audit_a@agentflow.ai', password: 'Password123!' }),
    });
    assert.strictEqual(regA.status, 201);
    const tokenA = regA.data.data.token;
    const userAId = regA.data.data.user.id;

    const regB = await apiReq('/api/v1/auth/register', {
      method: 'POST',
      body: JSON.stringify({ name: 'Audit User B', email: 'audit_b@agentflow.ai', password: 'Password123!' }),
    });
    assert.strictEqual(regB.status, 201);
    const tokenB = regB.data.data.token;

    // Socket.IO clients
    const sockA = ioClient(baseUrl, { auth: { token: tokenA }, reconnection: false });
    const sockB = ioClient(baseUrl, { auth: { token: tokenB }, reconnection: false });
    await Promise.all([
      new Promise((r) => sockA.on('connect', r)),
      new Promise((r) => sockB.on('connect', r)),
    ]);

    const eventsA = [];
    const eventsB = [];
    for (const evt of ['execution_started', 'step_started', 'step_completed', 'approval_required', 'approval_granted', 'approval_rejected', 'execution_completed', 'execution_failed']) {
      sockA.on(evt, (p) => eventsA.push({ evt, p }));
      sockB.on(evt, (p) => eventsB.push({ evt, p }));
    }

    // SCENARIO A: Successful read-only workflow (Problem -> Analyze -> Plan -> Approve -> Execute -> Report -> DB -> Socket.IO)
    const probARes = await apiReq('/api/v1/problems', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        title: 'Simulated Wi-Fi Troubleshooting',
        description: 'I have a simulated Wi-Fi connectivity problem on my Windows laptop. Create a network troubleshooting workflow. This is a simulation only. Do not execute commands.',
        category: 'it_support',
        priority: 'medium',
      }),
    });
    assert.strictEqual(probARes.status, 201);
    const probAId = probARes.data.data._id;

    const analyzeA = await apiReq(`/api/v1/problems/${probAId}/analyze`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.strictEqual(analyzeA.status, 200);
    assert.ok(analyzeA.data.data.analysis);

    const execAPlan = await ExecutionPlan.create({
      problemId: probAId,
      userId: userAId,
      planId: `e2e_plan_a_${Date.now()}`,
      selectedAgents: ['IT Support Agent'],
      steps: [
        {
          stepNumber: 1,
          agent: 'IT Support Agent',
          action: 'Create a network troubleshooting workflow for simulated Wi-Fi issue. Do not execute commands.',
          description: 'Read-only network troubleshooting workflow',
          dependsOn: [],
          requiresApproval: false,
        },
      ],
      isApproved: true,
      status: 'approved',
    });
    await Problem.updateOne({ _id: probAId }, { $set: { executionPlanId: execAPlan._id, status: 'planned' } });

    const execARes = await apiReq(`/api/v1/problems/${probAId}/execute?sync=true`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.strictEqual(execARes.status, 202);
    assert.strictEqual(execARes.data.data.status, 'completed');
    assert.strictEqual(execARes.data.data.stepResults[0].toolName, 'plan_network_troubleshooting');
    assert.strictEqual(execARes.data.data.stepResults[0].toolOutput.commands_executed, false);
    assert.ok(execARes.data.data.finalReport && execARes.data.data.finalReport.summary);
    const logsA = await ExecutionLog.find({ executionId: execARes.data.data._id, userId: userAId });
    assert.ok(logsA.some((l) => l.eventType === 'EXECUTION_STARTED'));
    assert.ok(logsA.some((l) => l.eventType === 'STEP_COMPLETED'));
    assert.ok(logsA.some((l) => l.eventType === 'EXECUTION_COMPLETED'));
    console.log('✓ Scenario A PASS: Successful read-only workflow (Analyze -> Execute -> Report -> MongoDB logs)');

    // SCENARIO B & G & I: Sensitive action requiring approval + Recovery without duplicate write + Unauthorized user access
    const probBRes = await apiReq('/api/v1/problems', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        title: 'Sensitive Dispatch E2E',
        description: 'Draft and send external email to ops@acme.com',
        category: 'email_task',
        priority: 'high',
      }),
    });
    const probBId = probBRes.data.data._id;
    const planB = await ExecutionPlan.create({
      problemId: probBId,
      userId: userAId,
      planId: `e2e_plan_b_${Date.now()}`,
      selectedAgents: ['Email Agent'],
      steps: [
        {
          stepNumber: 1,
          agent: 'Email Agent',
          action: 'Draft reply to client inquiry',
          description: 'Safe draft',
          dependsOn: [],
          requiresApproval: false,
        },
        {
          stepNumber: 2,
          agent: 'Email Agent',
          action: 'Send external email to ops@acme.com',
          description: 'Sensitive external dispatch',
          dependsOn: [1],
          requiresApproval: true,
          approvalReason: 'External email requires approval.',
        },
      ],
      isApproved: true,
      status: 'approved',
    });
    await Problem.updateOne({ _id: probBId }, { $set: { executionPlanId: planB._id, status: 'planned' } });

    const execBRes = await apiReq(`/api/v1/problems/${probBId}/execute?sync=true`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    const execBId = execBRes.data.data._id;
    assert.strictEqual(execBRes.data.data.status, 'waiting_approval');

    // Join owner socket to execution room
    await new Promise((r) => {
      sockA.emit('join_execution', execBId);
      sockA.once('joined_execution', r);
    });

    // Scenario I: Unauthorized User B attempts to access User A's execution & approval
    for (const [method, urlPath] of [
      ['GET', `/api/v1/executions/${execBId}`],
      ['GET', `/api/v1/executions/${execBId}/timeline`],
      ['GET', `/api/v1/executions/${execBId}/approval`],
      ['POST', `/api/v1/executions/${execBId}/approve`],
      ['POST', `/api/v1/executions/${execBId}/reject`],
    ]) {
      const unauthRes = await apiReq(urlPath, {
        method,
        headers: { Authorization: `Bearer ${tokenB}` },
        ...(method === 'POST'
          ? {
              body: JSON.stringify({
                approvalToken: 'x'.repeat(64),
                stepNumber: 2,
                toolName: 'send_email_message',
                toolInput: {},
              }),
            }
          : {}),
      });
      assert.strictEqual(unauthRes.status, 404, `Expected 404 for User B ${method} ${urlPath}`);
    }
    console.log('✓ Scenario I PASS: Unauthorized user blocked (404) on all execution & approval endpoints');

    // Scenario B: Owner fetches one-time token & approves
    const appGet = await apiReq(`/api/v1/executions/${execBId}/approval`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.strictEqual(appGet.status, 200);
    assert.ok(appGet.data.data.approvalToken);
    assert.strictEqual(appGet.data.data.riskLevel, 'high');

    const appPost = await apiReq(`/api/v1/executions/${execBId}/approve?sync=true`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        approvalToken: appGet.data.data.approvalToken,
        stepNumber: appGet.data.data.stepNumber,
        toolName: appGet.data.data.toolName,
        toolInput: appGet.data.data.toolInput,
      }),
    });
    assert.strictEqual(appPost.status, 200);
    assert.strictEqual(appPost.data.data.status, 'completed');
    assert.strictEqual(appPost.data.data.stepResults[1].dryRun, true);
    await new Promise((r) => setTimeout(r, 100));
    assert.ok(eventsA.some((e) => e.evt === 'approval_granted'));
    assert.strictEqual(eventsB.length, 0, 'User B must receive zero Socket.IO events');
    console.log('✓ Scenario B PASS: Sensitive action gated, approved, executed in dry-run, Socket.IO owner-only');

    // Scenario G: Recovery without duplicate write execution
    await Execution.updateOne({ _id: execBId }, { $set: { status: 'running' } });
    await executionService.recoverInterruptedExecutions(ioServer);
    const afterRecB = await Execution.findById(execBId);
    assert.strictEqual(afterRecB.status, 'completed');
    assert.strictEqual(afterRecB.stepResults.length, 2, 'Completed write step must not repeat on recovery');
    console.log('✓ Scenario G PASS: Recovery preserved completed steps without duplicate write execution');

    // SCENARIO C: User rejects an approval request
    const probCRes = await apiReq('/api/v1/problems', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        title: 'Reject Flow E2E',
        description: 'Send external email to reject@acme.com',
        category: 'email_task',
      }),
    });
    const probCId = probCRes.data.data._id;
    const planC = await ExecutionPlan.create({
      problemId: probCId,
      userId: userAId,
      planId: `e2e_plan_c_${Date.now()}`,
      selectedAgents: ['Email Agent'],
      steps: [
        {
          stepNumber: 1,
          agent: 'Email Agent',
          action: 'Send external email to reject@acme.com',
          description: 'Sensitive action',
          dependsOn: [],
          requiresApproval: true,
        },
      ],
      isApproved: true,
      status: 'approved',
    });
    await Problem.updateOne({ _id: probCId }, { $set: { executionPlanId: planC._id, status: 'planned' } });
    const execCRes = await apiReq(`/api/v1/problems/${probCId}/execute?sync=true`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    const execCId = execCRes.data.data._id;
    const appCGet = await apiReq(`/api/v1/executions/${execCId}/approval`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    const rejC = await apiReq(`/api/v1/executions/${execCId}/reject`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ stepNumber: 1, reason: 'Operator denied external send' }),
    });
    assert.strictEqual(rejC.status, 200);
    assert.strictEqual(rejC.data.data.status, 'failed');
    assert.strictEqual(rejC.data.data.pendingApproval.status, 'rejected');
    const postRejApprove = await apiReq(`/api/v1/executions/${execCId}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        approvalToken: appCGet.data.data.approvalToken,
        stepNumber: 1,
        toolName: appCGet.data.data.toolName,
        toolInput: appCGet.data.data.toolInput,
      }),
    });
    assert.strictEqual(postRejApprove.status, 409);
    console.log('✓ Scenario C PASS: Operator rejection halted execution & blocked subsequent approval (409)');

    // SCENARIO H: Execution interruption & server restart with uncertain mutating invocation
    const probHRes = await apiReq('/api/v1/problems', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ title: 'Crash Recovery E2E', description: 'Interrupted mutating step', category: 'email_task' }),
    });
    const probHId = probHRes.data.data._id;
    const planH = await ExecutionPlan.create({
      problemId: probHId,
      userId: userAId,
      planId: `e2e_plan_h_${Date.now()}`,
      selectedAgents: ['Email Agent'],
      steps: [
        {
          stepNumber: 1,
          agent: 'Email Agent',
          action: 'Send external email to crash@acme.com',
          description: 'Mutating step',
          dependsOn: [],
          requiresApproval: true,
        },
      ],
      isApproved: true,
      status: 'approved',
    });
    const idempKeyH = executionService.computeStepIdempotencyKey('placeholder', 1, 'Send external email to crash@acme.com', {});
    const crashedExec = await Execution.create({
      problemId: probHId,
      userId: userAId,
      planId: planH._id,
      status: 'running',
      currentAgent: 'Email Agent',
      totalSteps: 1,
      activeLock: { locked: true, lockOwner: 'dead_worker' },
      toolInvocations: [
        {
          idempotencyKey: 'will_be_updated',
          stepNumber: 1,
          toolName: 'send_email_message',
          isStateMutating: true,
          state: 'invoking',
        },
      ],
    });
    crashedExec.toolInvocations[0].idempotencyKey = executionService.computeStepIdempotencyKey(
      crashedExec._id.toString(),
      1,
      'Send external email to crash@acme.com',
      {}
    );
    await crashedExec.save();

    await executionService.recoverInterruptedExecutions(ioServer);
    const recoveredCrash = await Execution.findById(crashedExec._id);
    assert.strictEqual(recoveredCrash.status, 'failed');
    assert.strictEqual(recoveredCrash.stepResults[0].errorCategory, 'OUTCOME_UNKNOWN');
    const crashLogs = await ExecutionLog.find({ executionId: crashedExec._id });
    assert.ok(crashLogs.some((l) => l.eventType === 'RECOVERY_ON_STARTUP'));
    console.log('✓ Scenario H PASS: Server restart recovery flagged uncertain mutating invocation as OUTCOME_UNKNOWN');

    // SCENARIO J: Complete multi-step workflow with dependent specialist tasks (IT Support -> Business -> Career)
    const probJRes = await apiReq('/api/v1/problems', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        title: 'Multi-Specialist DAG Workflow',
        description: 'Check local service port, analyze business CSV metrics, and evaluate candidate resume.',
        category: 'general',
      }),
    });
    const probJId = probJRes.data.data._id;
    const planJ = await ExecutionPlan.create({
      problemId: probJId,
      userId: userAId,
      planId: `e2e_plan_j_${Date.now()}`,
      selectedAgents: ['IT Support Agent', 'Business Agent', 'Career Agent'],
      steps: [
        {
          stepNumber: 1,
          agent: 'IT Support Agent',
          action: 'Probe 127.0.0.1 socket on port 8000',
          description: 'Step 1 socket check',
          dependsOn: [],
          requiresApproval: false,
        },
        {
          stepNumber: 2,
          agent: 'Business Agent',
          action: 'Analyze Q1 revenue CSV',
          description: 'Step 2 business analytics',
          dependsOn: [1],
          requiresApproval: false,
        },
        {
          stepNumber: 3,
          agent: 'Career Agent',
          action: 'Evaluate candidate resume for AI Engineer',
          description: 'Step 3 career evaluation',
          dependsOn: [2],
          requiresApproval: false,
        },
      ],
      isApproved: true,
      status: 'approved',
    });
    await Problem.updateOne({ _id: probJId }, { $set: { executionPlanId: planJ._id, status: 'planned' } });

    const execJRes = await apiReq(`/api/v1/problems/${probJId}/execute?sync=true`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.strictEqual(execJRes.status, 202);
    assert.strictEqual(execJRes.data.data.status, 'completed');
    assert.strictEqual(execJRes.data.data.stepResults.length, 3);
    assert.deepStrictEqual(
      execJRes.data.data.stepResults.map((s) => s.stepNumber),
      [1, 2, 3]
    );
    assert.ok(execJRes.data.data.stepResults.every((s) => s.validationStatus === 'PASSED'));
    console.log('✓ Scenario J PASS: Multi-specialist dependent DAG workflow (Steps 1 -> 2 -> 3) completed & validated');

    sockA.close();
    sockB.close();

    console.log('\n=============================================================');
    console.log('ALL END-TO-END INTEGRATION AUDIT SCENARIOS (A,B,C,G,H,I,J) PASSED!');
    console.log('=============================================================\n');
  } catch (err) {
    console.error('\nE2E AUDIT FAILED:', err);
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

runE2EAudit();
