const crypto = require('crypto');
const Integration = require('../models/Integration');
const { encryptSecret, decryptSecret, sha256Hex } = require('../utils/credentialCrypto');

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_URL = 'https://www.googleapis.com/oauth2/v2/userinfo';

const PROVIDER_CONFIG = {
  gmail: {
    displayName: 'Gmail',
    scopes: [
      'https://www.googleapis.com/auth/gmail.readonly',
      'https://www.googleapis.com/auth/gmail.compose',
      'https://www.googleapis.com/auth/gmail.send',
      'https://www.googleapis.com/auth/userinfo.email',
    ],
  },
  google_drive: {
    displayName: 'Google Drive',
    scopes: [
      'https://www.googleapis.com/auth/drive.readonly',
      'https://www.googleapis.com/auth/drive.file',
      'https://www.googleapis.com/auth/userinfo.email',
    ],
  },
  google_sheets: {
    displayName: 'Google Sheets',
    scopes: [
      'https://www.googleapis.com/auth/spreadsheets',
      'https://www.googleapis.com/auth/drive.readonly',
      'https://www.googleapis.com/auth/userinfo.email',
    ],
  },
  google_calendar: {
    displayName: 'Google Calendar',
    scopes: [
      'https://www.googleapis.com/auth/calendar.readonly',
      'https://www.googleapis.com/auth/calendar.events',
      'https://www.googleapis.com/auth/userinfo.email',
    ],
  },
};

class GoogleOAuthService {
  isConfigured() {
    return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
  }

  getRedirectUri() {
    return (
      process.env.GOOGLE_REDIRECT_URI ||
      `http://localhost:${process.env.PORT || 5000}/api/v1/integrations/google/callback`
    );
  }

  getProviderCatalog() {
    return PROVIDER_CONFIG;
  }

  async initiateOAuth({ userId, provider }) {
    const cfg = PROVIDER_CONFIG[provider];
    if (!cfg) {
      const err = new Error(`Unsupported Google OAuth provider: ${provider}`);
      err.statusCode = 400;
      throw err;
    }

    if (!this.isConfigured()) {
      const err = new Error(
        'Google OAuth is not configured on the server (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET missing).'
      );
      err.statusCode = 503;
      throw err;
    }

    const rawState = `${provider}:${crypto.randomBytes(24).toString('hex')}`;
    const stateHash = sha256Hex(rawState);
    const codeVerifier = crypto.randomBytes(32).toString('base64url');
    const codeChallenge = crypto
      .createHash('sha256')
      .update(codeVerifier)
      .digest('base64url');

    let integration = await Integration.findOne({ userId, provider });
    if (!integration) {
      integration = new Integration({
        userId,
        provider,
        displayName: cfg.displayName,
        authType: 'oauth2',
      });
    }

    integration.oauthStateHash = stateHash;
    integration.pkceVerifierEncrypted = encryptSecret(codeVerifier);
    integration.oauthPendingExpiresAt = new Date(Date.now() + 10 * 60 * 1000);
    await integration.save();

    const params = new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID,
      redirect_uri: this.getRedirectUri(),
      response_type: 'code',
      scope: cfg.scopes.join(' '),
      access_type: 'offline',
      prompt: 'consent',
      state: rawState,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    });

    return {
      authUrl: `${GOOGLE_AUTH_URL}?${params.toString()}`,
      state: rawState,
      provider,
    };
  }

  async handleCallback({ code, state, oauthError = null }) {
    if (oauthError) {
      if (state) {
        await Integration.updateOne(
          { oauthStateHash: sha256Hex(state) },
          {
            $set: {
              status: 'error',
              lastError: `Google OAuth denied: ${oauthError}`,
              oauthStateHash: null,
              pkceVerifierEncrypted: null,
              oauthPendingExpiresAt: null,
            },
          }
        );
      }
      const err = new Error(`Google OAuth authorization failed: ${oauthError}`);
      err.statusCode = 400;
      throw err;
    }

    if (!code || !state) {
      const err = new Error('Missing OAuth code or state parameter');
      err.statusCode = 400;
      throw err;
    }

    if (!this.isConfigured()) {
      const err = new Error('Google OAuth is not configured on the server');
      err.statusCode = 503;
      throw err;
    }

    const stateHash = sha256Hex(state);
    const integration = await Integration.findOne({
      oauthStateHash: stateHash,
      oauthPendingExpiresAt: { $gt: new Date() },
    }).select('+oauthStateHash +pkceVerifierEncrypted +oauthPendingExpiresAt +encryptedRefreshToken');

    if (!integration) {
      const err = new Error('Invalid or expired OAuth state parameter');
      err.statusCode = 400;
      throw err;
    }

    const codeVerifier = decryptSecret(integration.pkceVerifierEncrypted);

    const tokenRes = await fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: process.env.GOOGLE_CLIENT_ID,
        client_secret: process.env.GOOGLE_CLIENT_SECRET,
        redirect_uri: this.getRedirectUri(),
        grant_type: 'authorization_code',
        code_verifier: codeVerifier,
      }).toString(),
    });

    const tokenData = await tokenRes.json();
    if (!tokenRes.ok || !tokenData.access_token) {
      integration.status = 'error';
      integration.lastError = tokenData.error_description || tokenData.error || 'OAuth token exchange failed';
      integration.oauthStateHash = null;
      integration.pkceVerifierEncrypted = null;
      await integration.save();
      const err = new Error(integration.lastError);
      err.statusCode = 400;
      throw err;
    }

    let accountEmail = integration.accountEmail;
    let accountName = integration.accountName;
    try {
      const userRes = await fetch(GOOGLE_USERINFO_URL, {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      });
      if (userRes.ok) {
        const uInfo = await userRes.json();
        accountEmail = uInfo.email || accountEmail;
        accountName = uInfo.name || accountEmail;
      }
    } catch {
      // Non-fatal if userinfo fails
    }

    integration.status = 'connected';
    integration.accountEmail = accountEmail;
    integration.accountName = accountName;
    integration.scopes = tokenData.scope
      ? String(tokenData.scope).split(' ').filter(Boolean)
      : PROVIDER_CONFIG[integration.provider]?.scopes || [];
    integration.encryptedAccessToken = encryptSecret(tokenData.access_token);
    if (tokenData.refresh_token) {
      integration.encryptedRefreshToken = encryptSecret(tokenData.refresh_token);
    }
    integration.tokenExpiresAt = new Date(Date.now() + (Number(tokenData.expires_in) || 3600) * 1000);
    integration.oauthStateHash = null;
    integration.pkceVerifierEncrypted = null;
    integration.oauthPendingExpiresAt = null;
    integration.lastError = null;
    integration.lastSyncedAt = new Date();
    integration.activityLogs.push({
      action: 'OAUTH_CONNECTED',
      status: 'success',
      summary: `Connected ${integration.displayName} account (${accountEmail || 'verified'})`,
      target: accountEmail || integration.provider,
      requiresApproval: false,
    });

    await integration.save();
    return integration;
  }

  async getValidAccessToken(userId, provider) {
    const integration = await Integration.findOne({ userId, provider }).select(
      '+encryptedAccessToken +encryptedRefreshToken'
    );

    if (!integration || integration.status === 'disconnected') {
      const err = new Error(`${PROVIDER_CONFIG[provider]?.displayName || provider} is not connected.`);
      err.statusCode = 400;
      throw err;
    }

    const expiresAt = integration.tokenExpiresAt ? new Date(integration.tokenExpiresAt).getTime() : 0;
    const needsRefresh = !expiresAt || expiresAt - Date.now() < 60 * 1000;

    if (!needsRefresh && integration.encryptedAccessToken) {
      return {
        accessToken: decryptSecret(integration.encryptedAccessToken),
        integration,
      };
    }

    if (!integration.encryptedRefreshToken) {
      integration.status = 'expired';
      integration.lastError = 'Access token expired and no refresh token is available. Reconnect required.';
      await integration.save();
      const err = new Error(integration.lastError);
      err.statusCode = 401;
      throw err;
    }

    if (!this.isConfigured()) {
      const err = new Error('Google OAuth client credentials are not configured for token refresh.');
      err.statusCode = 503;
      throw err;
    }

    const refreshToken = decryptSecret(integration.encryptedRefreshToken);
    const res = await fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: process.env.GOOGLE_CLIENT_ID,
        client_secret: process.env.GOOGLE_CLIENT_SECRET,
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
      }).toString(),
    });

    const data = await res.json();
    if (!res.ok || !data.access_token) {
      integration.status = 'expired';
      integration.lastError = data.error_description || data.error || 'Token refresh failed';
      await integration.save();
      const err = new Error(`OAuth token refresh failed: ${integration.lastError}`);
      err.statusCode = 401;
      throw err;
    }

    integration.encryptedAccessToken = encryptSecret(data.access_token);
    integration.tokenExpiresAt = new Date(Date.now() + (Number(data.expires_in) || 3600) * 1000);
    integration.status = 'connected';
    integration.lastError = null;
    await integration.save();

    return { accessToken: data.access_token, integration };
  }
}

module.exports = new GoogleOAuthService();
