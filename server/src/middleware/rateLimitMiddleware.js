/**
 * Lightweight per-user / per-IP sliding-window rate limiter middleware.
 */
function createRateLimiter({ windowMs = 60 * 1000, maxRequests = 20, keyPrefix = 'rl' } = {}) {
  const buckets = new Map();

  return (req, res, next) => {
    const now = Date.now();
    const userKey = req.user?._id ? String(req.user._id) : req.ip || 'anon';
    const key = `${keyPrefix}:${userKey}`;

    const timestamps = (buckets.get(key) || []).filter((ts) => now - ts < windowMs);
    if (timestamps.length >= maxRequests) {
      const oldest = timestamps[0];
      const retryAfterSec = Math.max(1, Math.ceil((windowMs - (now - oldest)) / 1000));
      res.set('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        success: false,
        message: 'Rate limit exceeded for document Q&A. Please try again shortly.',
      });
    }

    timestamps.push(now);
    buckets.set(key, timestamps);
    next();
  };
}

module.exports = { createRateLimiter };
