const express = require('express');
const router = express.Router();
const agentController = require('../controllers/agentController');
const { protect } = require('../middleware/auth');

router.use(protect);

router.get('/', agentController.getAgents);
router.post('/execute', agentController.executeAgentTask);

module.exports = router;
