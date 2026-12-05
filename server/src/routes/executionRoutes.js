const express = require('express');
const router = express.Router();
const executionController = require('../controllers/executionController');
const { protect } = require('../middleware/auth');
const {
  validateObjectIdParam,
  validateApproveStep,
  validateRejectStep,
} = require('../validators/executionValidator');

router.use(protect);

router.get('/', executionController.getExecutions);
router.get('/:id', validateObjectIdParam, executionController.getExecutionById);
router.get('/:id/timeline', validateObjectIdParam, executionController.getExecutionTimeline);
router.get('/:id/approval', validateObjectIdParam, executionController.getPendingApproval);
router.post('/:id/approve', validateApproveStep, executionController.approveStep);
router.post('/:id/reject', validateRejectStep, executionController.rejectStep);
router.post('/:id/pause', validateObjectIdParam, executionController.pauseExecution);
router.post('/:id/resume', validateObjectIdParam, executionController.resumeExecution);
router.post('/:id/cancel', validateObjectIdParam, executionController.cancelExecution);

module.exports = router;
