const assert = require('assert');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const { setRedisClientForTest, pingRedis } = require('../config/redis');
const approvalTokenStore = require('../services/approvalTokenStore');
const executionQueue = require('../services/executionQueue');
const { executeControlledExternalWrite } = require('../services/controlledWriteService');
const { computeParamHash, hashToken } = require('../services/approvalService');
const Execution = require('../models/Execution');
const ExecutionLog = require('../models/ExecutionLog');
const Problem = require('../models/Problem');
const ExecutionPlan = require('../models/ExecutionPlan');

// Lightweight in-process Redis-compatible store for deterministic unit/concurrency tests
function createInMemoryRedisDouble() {
  const store = new Map();
  const ttls = new Map();

  function purgeIfExpired(key) {
    const exp = ttls.get(key);
    if (exp && exp <= Date.now()) {
      store.delete(key);
      ttls.delete(key);
    }
  }

  return {
    _rawStore: store,
    async ping() {
      return 'PONG';
    },
    async set(key, value, ...args) {
      purgeIfExpired(key);
      let pxMs = null;
      let nx = false;
      for (let i = 0; i < args.length; i++) {
        if (String(args[i]).toUpperCase() === 'PX') {
          pxMs = Number(args[i + 1]);
          i++;
        } else if (String(args[i]).toUpperCase() === 'NX') {
          nx = true;
        }
      }
      if (nx && store.has(key)) return null;
      store.set(key, String(value));
      if (pxMs) ttls.set(key, Date.now() + pxMs);
      return 'OK';
    },
    async get(key) {
      purgeIfExpired(key);
      return store.has(key) ? store.get(key) : null;
    },
    async getdel(key) {
      purgeIfExpired(key);
      if (!store.has(key)) return null;
      const val = store.get(key);
      store.delete(key);
      ttls.delete(key);
      return val;
    },
    async del(key) {
      const existed = store.delete(key);
      ttls.delete(key);
      return existed ? 1 : 0;
    },
    async eval(_script, _numKeys, key, expectedOwner) {
      purgeIfExpired(key);
      if (store.get(key) === expectedOwner) {
        store.delete(key);
        ttls.delete(key);
        return 1;
      }
      return 0;
    },
  };
}

async function runProductionUpgradeTests() {
  console.log('\n=== RUNNING PRODUCTION UPGRADE TESTS (REDIS, LEASES, CONTROLLED WRITES) ===\n');
  process.env.CREDENTIAL_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef';
  const redisDouble = createInMemoryRedisDouble();
  setRedisClientForTest(redisDouble);

  let mongod;
  try {
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());

    // 1. Redis health ping
    const ping = await pingRedis();
    assert.strictEqual(ping.connected, true);
    assert.strictEqual(ping.status, 'connected');
    console.log('✓ Redis health ping verified');

    // 2. Encrypted approval token storage + Express restart persistence + single-use pop
    const rawToken = 'tok_super_secret_raw_value_123456';
    await approvalTokenStore.setToken('exec_restart_1', {
      rawToken,
      userId: 'user_owner_1',
      ttlMs: 60000,
    });
    const storedRawJson = redisDouble._rawStore.get('agentflow:approval:token:exec_restart_1');
    assert.ok(storedRawJson, 'Encrypted approval record must be stored in Redis');
    assert.strictEqual(storedRawJson.includes(rawToken), false, 'Plaintext approval token must NEVER be stored in Redis');

    // Simulate Express restart (clear in-memory fallback map; Redis retains encrypted token)
    approvalTokenStore.clearMemoryForTest();

    // Wrong user cannot pop token
    const wrongUserPop = await approvalTokenStore.popToken('exec_restart_1', 'user_attacker_2');
    assert.strictEqual(wrongUserPop, null);

    // Re-seed since pop deleted or test fresh key for owner
    await approvalTokenStore.setToken('exec_restart_2', {
      rawToken,
      userId: 'user_owner_1',
      ttlMs: 60000,
    });
    approvalTokenStore.clearMemoryForTest();
    const ownerPop1 = await approvalTokenStore.popToken('exec_restart_2', 'user_owner_1');
    assert.strictEqual(ownerPop1, rawToken, 'Owner must retrieve exact decrypted token after restart');
    const ownerPop2 = await approvalTokenStore.popToken('exec_restart_2', 'user_owner_1');
    assert.strictEqual(ownerPop2, null, 'Token must be single-use even across restarts');
    console.log('✓ Encrypted Redis approval token storage & restart persistence verified');

    // 3. Distributed worker lease & multi-replica startup recovery lock
    const w1 = await executionQueue.acquireExecutionLease('exec_concurrent_1', 'worker_1', 30000);
    const w2 = await executionQueue.acquireExecutionLease('exec_concurrent_1', 'worker_2', 30000);
    assert.strictEqual(w1, true, 'First worker must acquire lease');
    assert.strictEqual(w2, false, 'Second concurrent worker must be blocked by lease');
    await executionQueue.releaseExecutionLease('exec_concurrent_1', 'worker_2'); // wrong owner cannot release
    const w2AfterWrongRelease = await executionQueue.acquireExecutionLease('exec_concurrent_1', 'worker_2', 30000);
    assert.strictEqual(w2AfterWrongRelease, false);
    await executionQueue.releaseExecutionLease('exec_concurrent_1', 'worker_1');
    const w2AfterRelease = await executionQueue.acquireExecutionLease('exec_concurrent_1', 'worker_2', 30000);
    assert.strictEqual(w2AfterRelease, true, 'Second worker acquires lease after owner releases');

    const leader1 = await executionQueue.acquireStartupRecoveryLock('replica_1', 30000);
    const leader2 = await executionQueue.acquireStartupRecoveryLock('replica_2', 30000);
    assert.strictEqual(leader1, true);
    assert.strictEqual(leader2, false, 'Only one replica can run startup recovery');
    console.log('✓ Distributed worker leases & startup recovery leader lock verified');

    // 4. Controlled external write gate (disabled by default, param hash check, duplicate-write protection)
    const userId = new mongoose.Types.ObjectId();
    const prob = await Problem.create({ userId, title: 'Controlled Write', description: 'Test', category: 'email_task' });
    const plan = await ExecutionPlan.create({
      problemId: prob._id,
      userId,
      planId: 'plan_cw_1',
      steps: [{ stepNumber: 1, agent: 'Email Agent', action: 'Send email', description: 'Send', requiresApproval: true }],
      isApproved: true,
      status: 'approved',
    });
    const boundInput = { recipient: 'client@acme.com', subject: 'Hello', body: 'World' };
    const paramHash = computeParamHash(boundInput);
    const exec = await Execution.create({
      problemId: prob._id,
      userId,
      planId: plan._id,
      status: 'running',
      pendingApproval: {
        required: true,
        status: 'approved',
        isConsumed: true,
        userId,
        stepNumber: 1,
        action: 'Send email',
        toolName: 'send_email_message',
        toolInput: boundInput,
        paramHash,
        tokenHash: hashToken('raw_tok_1'),
        expiresAt: new Date(Date.now() + 60000),
      },
      toolInvocations: [
        { idempotencyKey: 'k_1', stepNumber: 1, toolName: 'send_email_message', isStateMutating: true, state: 'prepared' },
      ],
    });

    // 4a. Disabled by default
    process.env.ENABLE_LIVE_EXTERNAL_WRITES = 'false';
    let providerCalled = false;
    const disabledRes = await executeControlledExternalWrite({
      userId,
      executionId: exec._id,
      stepNumber: 1,
      toolName: 'send_email_message',
      toolInput: boundInput,
      idempotencyKey: 'k_1',
      providerExecutor: async () => {
        providerCalled = true;
        return { sent: true };
      },
    });
    assert.strictEqual(disabledRes.status, 'live_writes_disabled');
    assert.strictEqual(disabledRes.dry_run, true);
    assert.strictEqual(providerCalled, false);

    // 4b. Parameter tampering blocked
    await assert.rejects(
      () =>
        executeControlledExternalWrite({
          userId,
          executionId: exec._id,
          stepNumber: 1,
          toolName: 'send_email_message',
          toolInput: { ...boundInput, recipient: 'evil@attacker.com' },
          idempotencyKey: 'k_1',
        }),
      (err) => err.statusCode === 403
    );

    // 4c. Enabled with mocked provider
    process.env.ENABLE_LIVE_EXTERNAL_WRITES = 'true';
    const liveMockRes = await executeControlledExternalWrite({
      userId,
      executionId: exec._id,
      stepNumber: 1,
      toolName: 'send_email_message',
      toolInput: boundInput,
      idempotencyKey: 'k_1',
      providerExecutor: async () => ({ messageId: 'mock_msg_1' }),
    });
    assert.strictEqual(liveMockRes.status, 'executed');
    assert.strictEqual(liveMockRes.dry_run, false);
    assert.strictEqual(liveMockRes.result.messageId, 'mock_msg_1');
    process.env.ENABLE_LIVE_EXTERNAL_WRITES = 'false';

    // 4d. Duplicate write protection on outcome_unknown
    await Execution.updateOne(
      { _id: exec._id, 'toolInvocations.idempotencyKey': 'k_1' },
      { $set: { 'toolInvocations.$.state': 'outcome_unknown' } }
    );
    await assert.rejects(
      () =>
        executeControlledExternalWrite({
          userId,
          executionId: exec._id,
          stepNumber: 1,
          toolName: 'send_email_message',
          toolInput: boundInput,
          idempotencyKey: 'k_1',
        }),
      (err) => err.statusCode === 409
    );

    const logs = await ExecutionLog.find({ executionId: exec._id });
    assert.ok(logs.length >= 2);
    console.log('✓ Controlled Express external write gate & duplicate-write protection verified');

    console.log('\n=== ALL PRODUCTION UPGRADE TESTS PASSED ===\n');
  } finally {
    setRedisClientForTest(null);
    if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
    if (mongod) await mongod.stop();
  }
}

runProductionUpgradeTests().catch((err) => {
  console.error('PRODUCTION UPGRADE TESTS FAILED:', err);
  process.exit(1);
});
