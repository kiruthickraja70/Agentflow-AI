const IORedis = require('ioredis');

let redisClient = null;
let testOverrideClient = null;

function isRedisConfigured() {
  return Boolean(process.env.REDIS_URL || process.env.REDIS_HOST);
}

function getRedisConnectionOptions() {
  if (process.env.REDIS_URL) {
    return {
      url: process.env.REDIS_URL,
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
    };
  }
  return {
    host: process.env.REDIS_HOST || '127.0.0.1',
    port: Number(process.env.REDIS_PORT || 6379),
    password: process.env.REDIS_PASSWORD || undefined,
    db: Number(process.env.REDIS_DB || 0),
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    lazyConnect: true,
  };
}

function getRedisClient() {
  if (testOverrideClient) return testOverrideClient;
  if (!isRedisConfigured()) return null;
  if (redisClient) return redisClient;

  const opts = getRedisConnectionOptions();
  redisClient = opts.url
    ? new IORedis(opts.url, { maxRetriesPerRequest: null, enableReadyCheck: true })
    : new IORedis(opts);

  redisClient.on('error', (err) => {
    // Never log REDIS_URL or credentials
    console.error('[Redis] Connection error:', err.message);
  });

  return redisClient;
}

function setRedisClientForTest(client) {
  testOverrideClient = client;
}

async function pingRedis() {
  const client = getRedisClient();
  if (!client) {
    return { configured: false, connected: false, status: 'not_configured' };
  }
  try {
    const res = await client.ping();
    return { configured: true, connected: res === 'PONG', status: res === 'PONG' ? 'connected' : 'degraded' };
  } catch (err) {
    return { configured: true, connected: false, status: 'error', error: err.message };
  }
}

async function closeRedis() {
  if (redisClient) {
    try {
      await redisClient.quit();
    } catch {
      redisClient.disconnect();
    }
    redisClient = null;
  }
}

module.exports = {
  isRedisConfigured,
  getRedisConnectionOptions,
  getRedisClient,
  setRedisClientForTest,
  pingRedis,
  closeRedis,
};
