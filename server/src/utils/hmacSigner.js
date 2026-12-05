const crypto = require('crypto');

/**
 * Generates HMAC-SHA256 authentication headers for Express -> FastAPI requests.
 * Signs: timestamp, unique nonce, HTTP method, request path, and SHA-256 request body hash.
 */
function signInternalRequest(method, path, bodyString = '') {
  const secret = process.env.INTERNAL_API_SECRET;
  if (!secret) {
    throw new Error('INTERNAL_API_SECRET is not configured in environment.');
  }

  const timestamp = Math.floor(Date.now() / 1000).toString();
  const nonce = crypto.randomBytes(16).toString('hex');
  const bodyHash = crypto.createHash('sha256').update(bodyString, 'utf8').digest('hex');

  const canonicalPayload = `${timestamp}:${nonce}:${method.toUpperCase()}:${path}:${bodyHash}`;
  const signature = crypto
    .createHmac('sha256', secret)
    .update(canonicalPayload, 'utf8')
    .digest('hex');

  return {
    'x-internal-timestamp': timestamp,
    'x-internal-nonce': nonce,
    'x-internal-signature': signature,
  };
}

module.exports = { signInternalRequest };
