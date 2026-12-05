const mongoose = require('mongoose');

const activityLogSchema = new mongoose.Schema(
  {
    action: { type: String, required: true },
    status: { type: String, enum: ['success', 'pending_approval', 'rejected', 'failed'], required: true },
    summary: { type: String, default: '' },
    target: { type: String, default: '' },
    requiresApproval: { type: Boolean, default: false },
    timestamp: { type: Date, default: Date.now },
  },
  { _id: false }
);

const integrationSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    provider: {
      type: String,
      enum: ['gmail', 'google_drive', 'google_sheets', 'google_calendar', 'custom_api', 'webhook'],
      required: true,
      index: true,
    },
    displayName: {
      type: String,
      required: true,
      trim: true,
    },
    status: {
      type: String,
      enum: ['disconnected', 'connected', 'expired', 'error'],
      default: 'disconnected',
      index: true,
    },
    accountEmail: { type: String, default: null },
    accountName: { type: String, default: null },
    scopes: [{ type: String }],

    // Encrypted OAuth tokens (never selected by default, never returned to React or LLMs)
    encryptedAccessToken: { type: String, select: false, default: null },
    encryptedRefreshToken: { type: String, select: false, default: null },
    tokenExpiresAt: { type: Date, default: null },

    // Ephemeral OAuth PKCE & state validation
    oauthStateHash: { type: String, select: false, default: null },
    pkceVerifierEncrypted: { type: String, select: false, default: null },
    oauthPendingExpiresAt: { type: Date, select: false, default: null },

    // Controlled External API / Webhook configuration
    baseUrl: { type: String, default: null },
    allowedDomains: [{ type: String }],
    authType: {
      type: String,
      enum: ['oauth2', 'none', 'bearer', 'api_key', 'hmac'],
      default: 'oauth2',
    },
    encryptedApiSecret: { type: String, select: false, default: null },
    webhookSecretHash: { type: String, select: false, default: null },

    activityLogs: [activityLogSchema],
    lastError: { type: String, default: null },
    lastSyncedAt: { type: Date, default: null },
  },
  {
    timestamps: true,
  }
);

integrationSchema.index({ userId: 1, provider: 1 });

module.exports = mongoose.model('Integration', integrationSchema);
