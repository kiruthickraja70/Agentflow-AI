const crypto = require('crypto');
const { getRedisClient } = require('../config/redis');
const { encryptSecret, decryptSecret } = require('../utils/credentialCrypto');

const KEY_PREFIX = 'agentflow:approval:token:';
const fallbackMemoryStore = new Map();
let testFallbackKey = null;

function _encryptWithFallback(plaintext) {
  if (process.env.CREDENTIAL_ENCRYPTION_KEY && process.env.CREDENTIAL_ENCRYPTION_KEY.length >= 16) {
    return encryptSecret(plaintext);
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('CREDENTIAL_ENCRYPTION_KEY must be configured in production.');
  }
  if (!testFallbackKey) {
    testFallbackKey = crypto.randomBytes(32);
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', testFallbackKey, iv);
  const encrypted = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `dev:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

function _decryptWithFallback(payload) {
  if (!payload) return null;
  if (String(payload).startsWith('dev:')) {
    const [, ivHex, tagHex, dataHex] = String(payload).split(':');
    if (!testFallbackKey) return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', testFallbackKey, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const decrypted = Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]);
    return decrypted.toString('utf8');
  }
  return decryptSecret(payload);
}

class ApprovalTokenStore {
  async setToken(executionId, { rawToken, userId, ttlMs }) {
    const idStr = String(executionId);
    const expiresAt = Date.now() + Number(ttlMs || 15 * 60 * 1000);
    const encryptedToken = _encryptWithFallback(rawToken);
    const record = JSON.stringify({
      userId: String(userId),
      encryptedToken,
      expiresAt,
    });

    const redis = getRedisClient();
    if (redis) {
      await redis.set(`${KEY_PREFIX}${idStr}`, record, 'PX', Math.max(1000, Number(ttlMs)));
      return { backend: 'redis', encrypted: true };
    }

    fallbackMemoryStore.set(idStr, record);
    return { backend: 'memory_fallback', encrypted: true };
  }

  async popToken(executionId, userId) {
    const idStr = String(executionId);
    const key = `${KEY_PREFIX}${idStr}`;
    let rawRecord = null;

    const redis = getRedisClient();
    if (redis) {
      if (typeof redis.getdel === 'function') {
        rawRecord = await redis.getdel(key);
      } else {
        rawRecord = await redis.get(key);
        if (rawRecord) await redis.del(key);
      }
    } else {
      rawRecord = fallbackMemoryStore.get(idStr) || null;
      if (rawRecord) fallbackMemoryStore.delete(idStr);
    }

    if (!rawRecord) return null;

    let parsed;
    try {
      parsed = JSON.parse(rawRecord);
    } catch {
      return null;
    }

    if (parsed.userId !== String(userId)) {
      return null;
    }
    if (parsed.expiresAt && parsed.expiresAt <= Date.now()) {
      return null;
    }

    return _decryptWithFallback(parsed.encryptedToken);
  }

  async deleteToken(executionId) {
    const idStr = String(executionId);
    const redis = getRedisClient();
    if (redis) {
      await redis.del(`${KEY_PREFIX}${idStr}`);
    }
    fallbackMemoryStore.delete(idStr);
  }

  clearMemoryForTest() {
    fallbackMemoryStore.clear();
  }
}

module.exports = new ApprovalTokenStore();
