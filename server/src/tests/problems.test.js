const assert = require('assert');
const http = require('http');
const mongoose = require('mongoose');
const app = require('../app');
const User = require('../models/User');
const Problem = require('../models/Problem');
const ExecutionPlan = require('../models/ExecutionPlan');

let server;
let aiMockServer;
let baseUrl;
let authToken;
let userId;

async function request(path, options = {}) {
  const url = `${baseUrl}${path}`;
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

async function runProblemTests() {
  console.log('\n=== RUNNING BACKEND PROBLEM & PLANNER TESTS ===\n');

  try {
    // 1. Setup Mongo
    let mongoUri = process.env.MONGO_URI || 'mongodb://localhost:27017/agentflow_test';
    try {
      await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 2000 });
    } catch (e) {
      const { MongoMemoryServer } = require('mongodb-memory-server');
      const mongod = await MongoMemoryServer.create();
      mongoUri = mongod.getUri();
      await mongoose.connect(mongoUri);
    }
    console.log('✓ Connected to MongoDB');

    // 2. Start Mock AI Service on a test port to emulate FastAPI contract
    await new Promise((resolve) => {
      aiMockServer = http.createServer((req, res) => {
        let body = '';
        req.on('data', (chunk) => (body += chunk));
        req.on('end', () => {
          const parsed = body ? JSON.parse(body) : {};
          res.writeHead(200, { 'Content-Type': 'application/json' });

          if (req.url.includes('/analyze')) {
            const isIt = (parsed.title + ' ' + parsed.description).toLowerCase().includes('mongo');
            res.end(
              JSON.stringify({
                problem_id: parsed.problem_id,
                category: isIt ? 'it_support' : 'general',
                detected_intent: `Investigate ${parsed.title}`,
                requirements: ['Examine connection parameters', 'Verify port 27017'],
                missing_information: ['Port number', 'Target host'],
                clarification_questions: ['Is MongoDB running locally?'],
                recommended_specialists: ['IT Support Agent', 'Validation Agent'],
                confidence_score: 0.95,
              })
            );
          } else if (req.url.includes('/plan')) {
            res.end(
              JSON.stringify({
                problem_id: parsed.problem_id,
                plan_id: 'plan_test_abc123',
                selected_agents: ['IT Support Agent', 'Validation Agent'],
                steps: [
                  {
                    step_number: 1,
                    agent: 'Understanding Agent',
                    action: 'Extract Signatures',
                    description: 'Analyze parameters',
                    depends_on: [],
                    requires_approval: false,
                  },
                  {
                    step_number: 2,
                    agent: 'IT Support Agent',
                    action: 'Probe Socket & Port',
                    description: 'Verify 27017 is listening',
                    depends_on: [1],
                    requires_approval: false,
                  },
                  {
                    step_number: 3,
                    agent: 'Execution Agent',
                    action: 'Restart Service Daemon',
                    description: 'Restart database',
                    depends_on: [2],
                    requires_approval: true,
                    approval_reason: 'Restarting database daemon requires user authorization',
                  },
                ],
                estimated_duration_seconds: 24,
                requires_human_approval: true,
                approval_summary: 'Restarting database requires authorization',
              })
            );
          } else {
            res.writeHead(404);
            res.end();
          }
        });
      });

      aiMockServer.listen(0, () => {
        const aiPort = aiMockServer.address().port;
        process.env.AI_SERVICE_URL = `http://127.0.0.1:${aiPort}`;
        console.log(`✓ AI Service Mock running on ${process.env.AI_SERVICE_URL}`);
        resolve();
      });
    });

    // 3. Start Express server
    await new Promise((resolve) => {
      server = app.listen(0, () => {
        const port = server.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        console.log(`✓ Express server running on ${baseUrl}`);
        resolve();
      });
    });

    // 4. Create user and get JWT
    await User.deleteMany({ email: 'operator_phase2@agentflow.ai' });
    const regRes = await request('/api/v1/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Phase 2 Operator',
        email: 'operator_phase2@agentflow.ai',
        password: 'Password123!',
      }),
    });
    authToken = regRes.data.data.token;
    userId = regRes.data.data.user.id;
    console.log('✓ Test user authenticated');

    // TEST 1: Submit a problem (POST /api/v1/problems)
    console.log('\nTest 1: Submit Problem POST /api/v1/problems');
    const submitRes = await request('/api/v1/problems', {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        title: 'MongoDB Connection Refused',
        description: 'Application fails to connect to MongoDB on port 27017. Server logs show connection refused.',
        category: 'it_support',
        priority: 'high',
      }),
    });
    assert.strictEqual(submitRes.status, 201);
    assert.strictEqual(submitRes.data.success, true);
    assert.strictEqual(submitRes.data.data.status, 'submitted');
    const problemId = submitRes.data.data._id;
    console.log(`PASS: Problem submitted with ID: ${problemId}`);

    // TEST 2: List problems (GET /api/v1/problems)
    console.log('\nTest 2: List Problems GET /api/v1/problems');
    const listRes = await request('/api/v1/problems', {
      method: 'GET',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    assert.strictEqual(listRes.status, 200);
    assert.strictEqual(listRes.data.success, true);
    assert.ok(listRes.data.data.length >= 1);
    console.log(`PASS: Retrieved ${listRes.data.data.length} problem(s)`);

    // TEST 3: Analyze Problem via Understanding Agent (POST /api/v1/problems/:id/analyze)
    console.log('\nTest 3: Analyze Problem POST /api/v1/problems/:id/analyze');
    const analyzeRes = await request(`/api/v1/problems/${problemId}/analyze`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    assert.strictEqual(analyzeRes.status, 200);
    assert.strictEqual(analyzeRes.data.success, true);
    assert.strictEqual(analyzeRes.data.data.analysis.category, 'it_support');
    assert.ok(analyzeRes.data.data.analysis.recommended_specialists.includes('IT Support Agent'));
    console.log('PASS: Understanding Agent analyzed problem and populated specialists');

    // TEST 4: Plan Problem via Planner Agent (POST /api/v1/problems/:id/plan)
    console.log('\nTest 4: Formulate Execution Plan POST /api/v1/problems/:id/plan');
    const planRes = await request(`/api/v1/problems/${problemId}/plan`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        clarificationAnswers: { 'Is MongoDB running locally?': 'Yes, on localhost:27017' },
      }),
    });
    assert.strictEqual(planRes.status, 200);
    assert.strictEqual(planRes.data.success, true);
    assert.strictEqual(planRes.data.data.problem.status, 'planned');
    assert.ok(planRes.data.data.plan._id, 'ExecutionPlan should be persisted to MongoDB');
    assert.strictEqual(planRes.data.data.plan.steps.length, 3);
    assert.strictEqual(planRes.data.data.plan.isApproved, false);
    console.log(`PASS: Planner Agent created plan ID: ${planRes.data.data.plan.planId} in MongoDB`);

    // TEST 5: Approve Plan (POST /api/v1/problems/:id/approve)
    console.log('\nTest 5: Operator Approve Execution Plan POST /api/v1/problems/:id/approve');
    const approveRes = await request(`/api/v1/problems/${problemId}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${authToken}` },
    });
    assert.strictEqual(approveRes.status, 200);
    assert.strictEqual(approveRes.data.success, true);
    assert.strictEqual(approveRes.data.data.plan.isApproved, true);
    assert.strictEqual(approveRes.data.data.plan.status, 'approved');
    console.log('PASS: Execution Plan successfully approved by operator');

    console.log('\n=================================================');
    console.log('ALL BACKEND PROBLEM & PLANNER TESTS PASSED!');
    console.log('=================================================\n');
  } catch (err) {
    console.error('\nFAILED TEST:', err);
    process.exitCode = 1;
  } finally {
    if (server) server.close();
    if (aiMockServer) aiMockServer.close();
    await mongoose.disconnect();
    process.exit(process.exitCode || 0);
  }
}

runProblemTests();
