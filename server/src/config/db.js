const dns = require('dns');
const mongoose = require('mongoose');

const connectDB = async () => {
  const mongoUri = process.env.MONGO_URI;
  if (!mongoUri || !mongoUri.trim()) {
    console.error('[Database Error] MONGO_URI environment variable is not configured.');
    process.exit(1);
  }

  // Ensure Google DNS servers are set prior to MongoDB Atlas SRV resolution
  dns.setServers(['8.8.8.8', '8.8.4.4']);
  console.log('[Database] Initiating MongoDB connection (DNS:', dns.getServers().join(', '), ')...');

  try {
    const conn = await mongoose.connect(mongoUri, {
      dbName: 'agentflow_ai',
      serverSelectionTimeoutMS: 10000,
    });
    console.log(
      `[Database] Persistent MongoDB Connected: ${conn.connection.host} (database: ${conn.connection.name})`
    );
    return conn;
  } catch (error) {
    // Never log MONGO_URI to avoid exposing database credentials
    console.error(`[Database Error] Failed to connect to MongoDB: ${error.message}`);
    console.error(
      '[Database Error] Persistent database is required. Check MONGO_URI in server/.env and network/IP access list.'
    );
    process.exit(1);
  }
};

module.exports = connectDB;
