const express = require('express');
const mongoose = require('mongoose');
const { pingRedis } = require('../config/redis');
const router = express.Router();
const authRoutes = require('./authRoutes');
const problemRoutes = require('./problemRoutes');
const executionRoutes = require('./executionRoutes');
const documentRoutes = require('./documentRoutes');
const agentRoutes = require('./agentRoutes');
const taskRoutes = require('./taskRoutes');
const workflowRoutes = require('./workflowRoutes');
const notificationRoutes = require('./notificationRoutes');
const analyticsRoutes = require('./analyticsRoutes');
const integrationRoutes = require('./integrationRoutes');

router.use('/auth', authRoutes);
router.use('/problems', problemRoutes);
router.use('/executions', executionRoutes);
router.use('/documents', documentRoutes);
router.use('/agents', agentRoutes);
router.use('/tasks', taskRoutes);
router.use('/workflows', workflowRoutes);
router.use('/notifications', notificationRoutes);
router.use('/analytics', analyticsRoutes);
router.use('/integrations', integrationRoutes);

// Liveness probe endpoint
router.get('/health', (req, res) => {
  res.status(200).json({
    success: true,
    status: 'healthy',
    service: 'agentflow-express-api',
    timestamp: new Date().toISOString(),
  });
});

// Readiness probe endpoint (checks MongoDB, Redis if configured, and AI Service)
router.get('/ready', async (req, res) => {
  const mongoReady = mongoose.connection.readyState === 1;
  const redisStatus = await pingRedis();
  let aiServiceHealthy = false;
  const aiUrl = process.env.AI_SERVICE_URL || 'http://127.0.0.1:8000';
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const aiRes = await fetch(`${aiUrl}/health`, { signal: controller.signal });
    clearTimeout(timer);
    aiServiceHealthy = aiRes.ok;
  } catch {
    aiServiceHealthy = false;
  }

  const redisOk = !redisStatus.configured || redisStatus.connected;
  const allReady = mongoReady && redisOk && aiServiceHealthy;

  res.status(allReady ? 200 : 503).json({
    success: allReady,
    status: allReady ? 'ready' : 'degraded',
    checks: {
      mongodb: mongoReady ? 'connected' : 'disconnected',
      redis: redisStatus.status,
      ai_service: aiServiceHealthy ? 'healthy' : 'unreachable',
    },
    timestamp: new Date().toISOString(),
  });
});

module.exports = router;
