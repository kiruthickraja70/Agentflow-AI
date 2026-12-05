const assert = require('assert');
const http = require('http');
const mongoose = require('mongoose');
const app = require('../app');
const User = require('../models/User');

let server;
let baseUrl;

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

async function runTests() {
  console.log('\n=== RUNNING BACKEND AUTH & HEALTH TESTS ===\n');

  try {
    // 1. Setup in-memory mongo or connect to configured db
    let mongoUri = process.env.MONGO_URI || 'mongodb://localhost:27017/agentflow_test';
    try {
      await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 2000 });
      console.log('✓ Connected to MongoDB');
    } catch (e) {
      console.log('→ Local MongoDB not running, starting in-memory test Mongo...');
      const { MongoMemoryServer } = require('mongodb-memory-server');
      const mongod = await MongoMemoryServer.create();
      mongoUri = mongod.getUri();
      await mongoose.connect(mongoUri);
      console.log('✓ Connected to MongoMemoryServer at', mongoUri);
    }

    // Clear test users
    await User.deleteMany({ email: 'test_operator@agentflow.ai' });

    // 2. Start HTTP server on dynamic port
    await new Promise((resolve) => {
      server = app.listen(0, () => {
        const port = server.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        console.log(`✓ Test server running on ${baseUrl}`);
        resolve();
      });
    });

    // TEST 1: Health check
    console.log('\nTest 1: Health Check GET /api/v1/health');
    const health = await request('/api/v1/health');
    assert.strictEqual(health.status, 200);
    assert.strictEqual(health.data.status, 'healthy');
    assert.strictEqual(health.data.service, 'agentflow-express-api');
    console.log('PASS: Health Check verified successfully');

    // TEST 2: Registration
    console.log('\nTest 2: Register User POST /api/v1/auth/register');
    const registerRes = await request('/api/v1/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Test Operator',
        email: 'test_operator@agentflow.ai',
        password: 'Password123!',
      }),
    });
    assert.strictEqual(registerRes.status, 201);
    assert.strictEqual(registerRes.data.success, true);
    assert.ok(registerRes.data.data.token, 'Token should be returned');
    assert.strictEqual(registerRes.data.data.user.email, 'test_operator@agentflow.ai');
    console.log('PASS: User registration & JWT generation verified');

    const authToken = registerRes.data.data.token;

    // TEST 3: Duplicate Registration Rejection
    console.log('\nTest 3: Reject Duplicate Email Registration');
    const duplicateRes = await request('/api/v1/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Duplicate Operator',
        email: 'test_operator@agentflow.ai',
        password: 'Password123!',
      }),
    });
    assert.strictEqual(duplicateRes.status, 400);
    assert.strictEqual(duplicateRes.data.success, false);
    console.log('PASS: Duplicate registration safely blocked');

    // TEST 4: Login with Correct Password
    console.log('\nTest 4: Login User POST /api/v1/auth/login');
    const loginRes = await request('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: 'test_operator@agentflow.ai',
        password: 'Password123!',
      }),
    });
    assert.strictEqual(loginRes.status, 200);
    assert.strictEqual(loginRes.data.success, true);
    assert.ok(loginRes.data.data.token, 'Token should be returned');
    console.log('PASS: User authentication & credential matching verified');

    // TEST 5: Login with Wrong Password Rejection
    console.log('\nTest 5: Reject Invalid Password');
    const wrongLoginRes = await request('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: 'test_operator@agentflow.ai',
        password: 'WrongPassword!',
      }),
    });
    assert.strictEqual(wrongLoginRes.status, 401);
    assert.strictEqual(wrongLoginRes.data.success, false);
    console.log('PASS: Invalid password rejected with 401');

    // TEST 6: Protected Route GET /api/v1/auth/me
    console.log('\nTest 6: Protected Profile GET /api/v1/auth/me');
    const meRes = await request('/api/v1/auth/me', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${authToken}`,
      },
    });
    assert.strictEqual(meRes.status, 200);
    assert.strictEqual(meRes.data.success, true);
    assert.strictEqual(meRes.data.data.user.email, 'test_operator@agentflow.ai');
    console.log('PASS: JWT Bearer authentication & role guard verified');

    // TEST 7: Reject Unauthenticated Request
    console.log('\nTest 7: Reject Unauthenticated Profile Request');
    const unauthRes = await request('/api/v1/auth/me', {
      method: 'GET',
    });
    assert.strictEqual(unauthRes.status, 401);
    assert.strictEqual(unauthRes.data.success, false);
    console.log('PASS: Unauthenticated access blocked with 401');

    console.log('\n========================================');
    console.log('ALL 7 BACKEND API & AUTH TESTS PASSED!');
    console.log('========================================\n');
  } catch (error) {
    console.error('\nFAILED TEST:', error);
    process.exitCode = 1;
  } finally {
    if (server) {
      server.close();
    }
    await mongoose.disconnect();
    process.exit(process.exitCode || 0);
  }
}

runTests();
