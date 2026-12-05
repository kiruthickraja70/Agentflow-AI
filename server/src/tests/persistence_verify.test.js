const assert = require('assert');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const User = require('../models/User');
const Problem = require('../models/Problem');
const ExecutionPlan = require('../models/ExecutionPlan');

async function testDiskPersistence() {
  console.log('\n=== RUNNING MONGODB DISK PERSISTENCE VERIFICATION ===\n');

  const testDbDir = path.join(__dirname, '../../test_data_persistent');
  if (!fs.existsSync(testDbDir)) {
    fs.mkdirSync(testDbDir, { recursive: true });
  }

  let mongodInstance;
  let testProblemId;
  let testPlanId;
  let testUserId;

  try {
    console.log('Phase 2.A: Starting MongoDB with persistent disk dbPath:', testDbDir);
    mongodInstance = await MongoMemoryServer.create({
      instance: {
        dbPath: testDbDir,
        dbName: 'agentflow_persistent_db',
        storageEngine: 'wiredTiger',
      },
    });

    const uri = mongodInstance.getUri();
    console.log(`✓ Connected to persistent MongoDB storage at ${uri}`);

    // Connect Server Session 1
    await mongoose.connect(uri, { dbName: 'agentflow_persistent_db' });

    // Create User
    const user = await User.create({
      name: 'Persistent Operator',
      email: `persist_${Date.now()}@agentflow.ai`,
      password: 'SecurePassword123!',
    });
    testUserId = user._id;

    // Create Problem
    const problem = await Problem.create({
      userId: testUserId,
      title: 'Persistent Database Verification Test',
      description: 'Verifying that problem and plan records survive full server restarts.',
      category: 'it_support',
      priority: 'urgent',
      status: 'planned',
    });
    testProblemId = problem._id;

    // Create ExecutionPlan
    const plan = await ExecutionPlan.create({
      problemId: testProblemId,
      userId: testUserId,
      planId: `plan_persistent_${Date.now()}`,
      selectedAgents: ['IT Support Agent', 'Validation Agent'],
      steps: [
        {
          stepNumber: 1,
          agent: 'IT Support Agent',
          action: 'Verify Disk Storage',
          description: 'Ensure records survive shutdown',
          dependsOn: [],
          requiresApproval: true,
          approvalReason: 'Operator verification',
        },
      ],
      isApproved: true,
      status: 'approved',
      approvedAt: new Date(),
    });
    testPlanId = plan._id;

    problem.executionPlanId = testPlanId;
    await problem.save();

    console.log(`✓ [Session 1] Created Problem ID: ${testProblemId}`);
    console.log(`✓ [Session 1] Created ExecutionPlan ID: ${testPlanId} (isApproved: true)`);

    // Complete Disconnect & Server Shutdown
    console.log('\nPhase 2.B: Simulating full Server & Connection Shutdown...');
    await mongoose.disconnect();
    await mongodInstance.stop();
    console.log('✓ Server session 1 terminated. Connections completely closed.');

    // Verify files physically exist on disk
    const diskFiles = fs.readdirSync(testDbDir);
    console.log(`✓ Confirmed ${diskFiles.length} WiredTiger physical database files written to disk.`);

    // Server Session 2: Restart Server and Mount the same persistent dbPath
    console.log('\nPhase 2.C: Restarting Server & Reconnecting to persistent disk dbPath...');
    mongodInstance = await MongoMemoryServer.create({
      instance: {
        dbPath: testDbDir,
        dbName: 'agentflow_persistent_db',
        storageEngine: 'wiredTiger',
      },
    });

    const newUri = mongodInstance.getUri();
    await mongoose.connect(newUri, { dbName: 'agentflow_persistent_db' });
    console.log(`✓ Server session 2 reconnected to: ${newUri}`);

    // Verify records exist after server restart
    const loadedProblem = await Problem.findById(testProblemId).populate('executionPlanId');
    assert.ok(loadedProblem, 'Problem record MUST persist after server restart');
    assert.strictEqual(loadedProblem.title, 'Persistent Database Verification Test');
    assert.strictEqual(loadedProblem.status, 'planned');
    console.log('✓ PASS: Problem record survived server restart intact');

    const loadedPlan = await ExecutionPlan.findById(testPlanId);
    assert.ok(loadedPlan, 'ExecutionPlan record MUST persist after server restart');
    assert.strictEqual(loadedPlan.isApproved, true);
    assert.strictEqual(loadedPlan.status, 'approved');
    assert.strictEqual(loadedPlan.steps.length, 1);
    console.log('✓ PASS: ExecutionPlan record survived server restart intact');

    console.log('\n======================================================');
    console.log('MONGODB DISK PERSISTENCE VERIFICATION PASSED 100%!');
    console.log('======================================================\n');
  } catch (err) {
    console.error('\nFAILED PERSISTENCE TEST:', err);
    process.exitCode = 1;
  } finally {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
    if (mongodInstance) {
      await mongodInstance.stop();
    }
    // Clean up test data
    try {
      fs.rmSync(testDbDir, { recursive: true, force: true });
    } catch (e) {}
    process.exit(process.exitCode || 0);
  }
}

testDiskPersistence();
