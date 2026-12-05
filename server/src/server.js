const path = require('path');
const dns = require('dns');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

// Configure Node.js DNS servers before any MongoDB/Mongoose SRV lookup
dns.setServers(['8.8.8.8', '8.8.4.4']);
console.log('[DNS] Configured Node.js DNS servers:', dns.getServers().join(', '));

const http = require('http');
const { Server } = require('socket.io');
const app = require('./app');
const connectDB = require('./config/db');
const initSockets = require('./sockets');
const executionService = require('./services/executionService');
const executionQueue = require('./services/executionQueue');
const { closeRedis } = require('./config/redis');

const PORT = process.env.PORT || 5000;

const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: process.env.CLIENT_URL || 'http://localhost:5173',
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
    credentials: true,
  },
});

initSockets(io);

// Attach io to server instance so controllers/services can emit events
app.set('io', io);

connectDB().then(() => {
  if (executionQueue.isDistributedQueueActive()) {
    executionQueue.startExecutionWorker(
      (execId, socketIo) => executionService.runExecutionLoop(execId, socketIo),
      io
    );
    console.log('[Queue] BullMQ distributed execution worker started.');
  }

  executionService.recoverInterruptedExecutions(io).catch((err) => {
    console.error('[Recovery] Startup execution recovery error:', err.message);
  });

  server.listen(PORT, () => {
    console.log(`[Server] Agentflow Express Server running in ${process.env.NODE_ENV} mode on port ${PORT}`);
  });
});

async function gracefulShutdown(signal) {
  console.log(`[Server] Received ${signal}. Shutting down gracefully...`);
  try {
    await executionQueue.closeExecutionQueue();
    await closeRedis();
    server.close(() => {
      console.log('[Server] HTTP server closed cleanly.');
      process.exit(0);
    });
  } catch (err) {
    console.error('[Server] Error during graceful shutdown:', err.message);
    process.exit(1);
  }
}

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
