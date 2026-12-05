require('dotenv').config();
const dns = require('dns');
dns.setServers(['8.8.8.8', '8.8.4.4']);

const mongoose = require('mongoose');
const Integration = require('../models/Integration');
const googleOAuth = require('../services/googleOAuthService');
const integrationService = require('../services/integrationService');

async function verifyLiveGoogleOAuth() {
  console.log('\n=== PHASE 7.1 LIVE GOOGLE OAUTH VERIFICATION ===\n');

  const hasEncKey = Boolean(process.env.CREDENTIAL_ENCRYPTION_KEY && process.env.CREDENTIAL_ENCRYPTION_KEY.length >= 32);
  const hasClientId = Boolean(process.env.GOOGLE_CLIENT_ID);
  const hasClientSecret = Boolean(process.env.GOOGLE_CLIENT_SECRET);
  const redirectUri = googleOAuth.getRedirectUri();

  console.log('Config Check:');
  console.log('- CREDENTIAL_ENCRYPTION_KEY (>=32 chars):', hasEncKey);
  console.log('- GOOGLE_CLIENT_ID configured:', hasClientId);
  console.log('- GOOGLE_CLIENT_SECRET configured:', hasClientSecret);
  console.log('- Effective Redirect URI:', redirectUri);

  if (!hasClientId || !hasClientSecret) {
    console.log('\nBLOCKED: Live Google OAuth cannot run until GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are configured in server/.env.');
    process.exit(0);
  }

  if (!process.env.MONGO_URI) {
    console.log('\nBLOCKED: MONGO_URI is not configured in server/.env.');
    process.exit(1);
  }

  await mongoose.connect(process.env.MONGO_URI, { dbName: 'agentflow_ai' });
  console.log('✓ Connected to MongoDB Atlas (agentflow_ai)');

  try {
    const connected = await Integration.find({
      provider: { $in: ['gmail', 'google_drive', 'google_sheets', 'google_calendar'] },
      status: 'connected',
    }).select('+encryptedAccessToken +encryptedRefreshToken');

    if (connected.length === 0) {
      console.log('\nINFO: No connected Google Workspace accounts found in MongoDB Atlas yet.');
      console.log('Complete browser OAuth via /integrations in the React app, then re-run this verification.');
      return;
    }

    for (const conn of connected) {
      console.log(`\nChecking ${conn.provider} (${conn.accountEmail || 'unknown'})...`);
      const parts = String(conn.encryptedAccessToken || '').split(':');
      console.log(`- Encrypted access token stored in AES-256-GCM format: ${parts.length === 3}`);
      console.log(`- Encrypted refresh token present: ${Boolean(conn.encryptedRefreshToken)}`);

      try {
        if (conn.provider === 'gmail') {
          const msgs = await integrationService.listGmailMessages(conn.userId, { maxResults: 3 });
          console.log(`✓ Live Gmail API succeeded (${msgs.length} message(s) retrieved)`);
        } else if (conn.provider === 'google_drive') {
          const files = await integrationService.listDriveFiles(conn.userId, { pageSize: 3 });
          console.log(`✓ Live Google Drive API succeeded (${files.length} file(s) retrieved)`);
        } else if (conn.provider === 'google_calendar') {
          const events = await integrationService.listCalendarEvents(conn.userId, { maxResults: 3 });
          console.log(`✓ Live Google Calendar API succeeded (${events.length} event(s) retrieved)`);
        } else if (conn.provider === 'google_sheets') {
          await googleOAuth.getValidAccessToken(conn.userId, 'google_sheets');
          console.log('✓ Live Google Sheets OAuth token validated/refreshed');
        }
      } catch (err) {
        console.log(`✗ Live ${conn.provider} API failed: ${err.message}`);
      }
    }
  } finally {
    await mongoose.disconnect();
  }
}

verifyLiveGoogleOAuth().catch((err) => {
  console.error('LIVE VERIFY ERROR:', err.message);
  process.exit(1);
});
