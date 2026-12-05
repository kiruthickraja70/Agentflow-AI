const express = require('express');
const router = express.Router();
const problemController = require('../controllers/problemController');
const executionController = require('../controllers/executionController');
const { protect } = require('../middleware/auth');
const { validateCreateProblem } = require('../validators/problemValidator');
const { validateObjectIdParam } = require('../validators/executionValidator');

// All problem routes require user authentication
router.use(protect);

router.post('/', validateCreateProblem, problemController.createProblem);
router.get('/', problemController.getProblems);
router.get('/:id', problemController.getProblemById);
router.post('/:id/analyze', problemController.analyzeProblem);
router.post('/:id/plan', problemController.planProblem);
router.post('/:id/approve', problemController.approvePlan);
router.post('/:id/execute', validateObjectIdParam, executionController.startExecution);

module.exports = router;
