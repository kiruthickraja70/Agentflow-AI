const express = require('express');
const router = express.Router();
const taskController = require('../controllers/taskController');
const { protect } = require('../middleware/auth');
const { validateObjectIdParam } = require('../validators/executionValidator');

router.use(protect);

router.post('/', taskController.createTask);
router.get('/', taskController.getTasks);
router.get('/:id', validateObjectIdParam, taskController.getTaskById);
router.put('/:id', validateObjectIdParam, taskController.updateTask);
router.post('/:id/comments', validateObjectIdParam, taskController.addComment);
router.post('/:id/execute', validateObjectIdParam, taskController.executeTask);
router.delete('/:id', validateObjectIdParam, taskController.deleteTask);

module.exports = router;
