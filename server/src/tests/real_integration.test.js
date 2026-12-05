const assert = require('assert');
const { spawn } = require('child_process');
const path = require('path');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const app = require('../app');
const User = require('../models/User');
const Problem = require('../models/Problem');
const ExecutionPlan = require('../models/ExecutionPlan');

let expressServer;
let mongod;
let fastApiProcess;
let expressBaseUrl;
const FASTAPI_PORT = 8018;

async function request(path, options = {}) {
  const url = `${expressBaseUrl}${path}`;
  const response = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const data = await response.json();
  return { status: response.status, data };
}

async function waitForFastApi(url, timeoutMs = 20000) {
  const startTime = Date.now();
  while (Date.now() - startTime < timeoutMs) {
    try {
      const res = await fetch(`${url}/health`);
      if (res.ok) {
        return true;
      }
    } catch (e) {
      // Retry after delay
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`FastAPI did not start within ${timeoutMs}ms`);
}

async function runRealIntegration() {
  console.log('\n=== RUNNING REAL EXPRESS-TO-FASTAPI INTEGRATION TESTS ===\n');

  try {
    // 1. Setup Mongo
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
    console.log('✓ MongoDB test instance initialized');

    // 2. Start Real Python FastAPI Service on port 8018
    const pythonExe = path.join(__dirname, '../../../ai-service/venv/Scripts/python.exe');
    console.log(`Starting real FastAPI service with ${pythonExe}...`);

    fastApiProcess = spawn(
      pythonExe,
      ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', String(FASTAPI_PORT)],
      {
        cwd: path.join(__dirname, '../../../ai-service'),
        env: {
          ...process.env,
          PYTHONPATH: path.join(__dirname, '../../../ai-service'),
          AI_SERVICE_PORT: String(FASTAPI_PORT),
        },
      }
    );

    fastApiProcess.stderr.on('data', (d) => {
      // debug if needed
    });

    const fastApiUrl = `http://127.0.0.1:${FASTAPI_PORT}`;
    await waitForFastApi(fastApiUrl);
    console.log(`✓ Real FastAPI service is LIVE and responding at ${fastApiUrl}/health`);

    // 3. Configure Express to call the REAL FastAPI instance
    process.env.AI_SERVICE_URL = fastApiUrl;

    await new Promise((resolve) => {
      expressServer = app.listen(0, () => {
        const port = expressServer.address().port;
        expressBaseUrl = `http://127.0.0.1:${port}`;
        console.log(`✓ Express server running on ${expressBaseUrl}`);
        resolve();
      });
    });

    // 4. Register & Authenticate User
    const regRes = await request('/api/v1/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Real Integration Tester',
        email: 'real_integration@agentflow.ai',
        password: 'Password123!',
      }),
    });
    const authToken = regRes.data.data.token;
    console.log('✓ Registered and authenticated user in Express');

    // TEST 1: Submit Real Problem
    console.log('\nTest 1: Submit problem to Express POST /api/v1/problems');
    const createRes = await request('/api/v1/problems', {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        title: 'Production MongoDB port 27017 refused',
        description: 'Database connection failed with ECONNREFUSED on port 27017 during high load. Need diagnostics and plan.',
        category: 'it_support',
        priority: 'urgent',
      }),
    });
    assert.strictEqual(createRes.status, 201);
    const problemId = createRes.data.data._id;
    console.log(`✓ PASS: Problem created with ID: ${problemId}`);

    // TEST 2: Express calls Real FastAPI /api/v1/ai/analyze
    console.log('\nTest 2: Express calls Real FastAPI for Understanding (POST /problems/:id/analyze)');
    const analyzeRes = await request(`/api/v1/problems/${problemId}/analyze`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    assert.strictEqual(analyzeRes.status, 200);
    assert.strictEqual(analyzeRes.data.success, true);
    const analysis = analyzeRes.data.data.analysis;
    assert.strictEqual(analysis.category, 'it_support');
    assert.ok(analysis.recommended_specialists.includes('IT Support Agent'));
    assert.ok(analysis.source === 'gemini' || analysis.source === 'deterministic_fallback');
    console.log(`✓ PASS: Real FastAPI Understanding Agent returned analysis (source: ${analysis.source})`);

    // TEST 3: Express calls Real FastAPI /api/v1/ai/plan & saves in MongoDB
    console.log('\nTest 3: Express calls Real FastAPI for Planning (POST /problems/:id/plan)');
    const planRes = await request(`/api/v1/problems/${problemId}/plan`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        clarificationAnswers: { 'Is your MongoDB instance running locally?': 'Yes, on 127.0.0.1:27017' },
      }),
    });
    assert.strictEqual(planRes.status, 200);
    assert.strictEqual(planRes.data.success, true);
    const plan = planRes.data.data.plan;
    assert.ok(plan._id);
    assert.ok(plan.steps.length >= 4);
    assert.strictEqual(plan.requiresHumanApproval, true);
    console.log(`✓ PASS: Real FastAPI Planner Agent returned DAG plan with ${plan.steps.length} steps, persisted in MongoDB`);

    // TEST 4: Approve the plan
    console.log('\nTest 4: Approve Plan (POST /problems/:id/approve)');
    const approveRes = await request(`/api/v1/problems/${problemId}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    assert.strictEqual(approveRes.status, 200);
    assert.strictEqual(approveRes.data.data.plan.isApproved, true);
    console.log('✓ PASS: Plan approved successfully');

    // TEST 5: Verify Connection Error Handling when FastAPI is unreachable
    console.log('\nTest 5: Verify Error Handling when FastAPI is unreachable');
    process.env.AI_SERVICE_URL = 'http://127.0.0.1:59999'; // Dead port

    const failRes = await request(`/api/v1/problems/${problemId}/analyze`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    assert.strictEqual(failRes.status, 500);
    assert.strictEqual(failRes.data.success, false);
    assert.ok(failRes.data.error.includes('AI Analysis Service is currently unavailable'));
    console.log('✓ PASS: Gracefully caught unreachable AI service without server crash');

    console.log('\n======================================================');
    console.log('REAL EXPRESS-TO-FASTAPI INTEGRATION PASSED 100%!');
    console.log('======================================================\n');
  } catch (err) {
    console.error('\nFAILED REAL INTEGRATION TEST:', err);
    process.exitCode = 1;
  } finally {
    if (expressServer) expressServer.close();
    if (fastApiProcess) fastApiProcess.kill();
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
    if (mongod) await mongod.stop();
    process.exit(process.exitCode || 0);
  }
}

runRealIntegration();
