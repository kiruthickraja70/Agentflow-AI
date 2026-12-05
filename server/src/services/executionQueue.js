const { Queue, Worker } = require('bullmq');
const { getRedisClient, isRedisConfigured } = require('../config/redis');

const EXECUTION_QUEUE_NAME = 'agentflow-executions';
const LEASE_TTL_MS = 120000; // 2-minute distributed execution lease
const STARTUP_LOCK_KEY = 'agentflow:lock:startup_recovery';
const EXEC_LOCK_PREFIX = 'agentflow:lock:execution:';

const RELEASE_LOCK_LUA = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end
`;

let executionQueue = null;
let executionWorker = null;

function _createQueue() {
  const connection = getRedisClient();
  if (!connection) return null;
  if (!executionQueue) {
    executionQueue = new Queue(EXECUTION_QUEUE_NAME, {
      connection,
      defaultJobOptions: {
        attempts: 1, // Step-level retries are managed durably by RecoveryAgent
        removeOnComplete: 200,
        removeOnFail: 500,
      },
    });
  }
  return executionQueue;
}

async function enqueueExecutionJob(executionId, reason = 'start') {
  const queue = _createQueue();
  if (!queue) {
    return { queued: false, mode: 'in_process' };
  }
  const jobId = `exec_${executionId}`;
  await queue.add(
    'run-execution',
    { executionId: String(executionId), reason },
    { jobId }
  );
  return { queued: true, mode: 'bullmq', jobId };
}

function startExecutionWorker(runExecutionFn, io = null) {
  const connection = getRedisClient();
  if (!connection) return null;
  if (executionWorker) return executionWorker;

  executionWorker = new Worker(
    EXECUTION_QUEUE_NAME,
    async (job) => {
      const { executionId } = job.data;
      await runExecutionFn(executionId, io);
    },
    {
      connection,
      concurrency: Number(process.env.WORKER_CONCURRENCY || 4),
      lockDuration: 60000,
      stalledInterval: 30000,
    }
  );

  executionWorker.on('failed', (job, err) => {
    console.error(`[BullMQ] Job ${job?.id} failed:`, err.message);
  });

  return executionWorker;
}

async function acquireExecutionLease(executionId, lockOwner, ttlMs = LEASE_TTL_MS) {
  const redis = getRedisClient();
  if (!redis) return true; // MongoDB atomic lock handles single-instance / unconfigured Redis
  const res = await redis.set(`${EXEC_LOCK_PREFIX}${executionId}`, lockOwner, 'PX', ttlMs, 'NX');
  return res === 'OK';
}

async function releaseExecutionLease(executionId, lockOwner) {
  const redis = getRedisClient();
  if (!redis) return;
  try {
    await redis.eval(RELEASE_LOCK_LUA, 1, `${EXEC_LOCK_PREFIX}${executionId}`, lockOwner);
  } catch (err) {
    console.error('[Redis] Failed to release execution lease:', err.message);
  }
}

async function acquireStartupRecoveryLock(ownerId, ttlMs = 30000) {
  const redis = getRedisClient();
  if (!redis) return true;
  const res = await redis.set(STARTUP_LOCK_KEY, ownerId, 'PX', ttlMs, 'NX');
  return res === 'OK';
}

async function closeExecutionQueue() {
  if (executionWorker) {
    await executionWorker.close();
    executionWorker = null;
  }
  if (executionQueue) {
    await executionQueue.close();
    executionQueue = null;
  }
}

function isDistributedQueueActive() {
  return isRedisConfigured();
}

module.exports = {
  EXECUTION_QUEUE_NAME,
  enqueueExecutionJob,
  startExecutionWorker,
  acquireExecutionLease,
  releaseExecutionLease,
  acquireStartupRecoveryLock,
  closeExecutionQueue,
  isDistributedQueueActive,
};
