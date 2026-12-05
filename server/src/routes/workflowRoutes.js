const express = require('express');
const router = express.Router();
const workflowController = require('../controllers/workflowController');
const { protect } = require('../middleware/auth');
const { validateObjectIdParam } = require('../validators/executionValidator');

router.use(protect);

router.get('/templates', workflowController.getTemplates);
router.post('/', workflowController.createWorkflow);
router.get('/', workflowController.getWorkflows);
router.get('/:id', validateObjectIdParam, workflowController.getWorkflowById);
router.put('/:id', validateObjectIdParam, workflowController.updateWorkflow);
router.delete('/:id', validateObjectIdParam, workflowController.deleteWorkflow);
router.post('/:id/execute', validateObjectIdParam, workflowController.executeWorkflow);
router.get('/:id/history', validateObjectIdParam, workflowController.getWorkflowHistory);

module.exports = router;
