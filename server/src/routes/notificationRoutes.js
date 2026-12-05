const express = require('express');
const router = express.Router();
const notificationController = require('../controllers/notificationController');
const { protect } = require('../middleware/auth');
const { validateObjectIdParam } = require('../validators/executionValidator');

router.use(protect);

router.get('/', notificationController.getNotifications);
router.post('/check-deadlines', notificationController.checkDeadlineAlerts);
router.patch('/read-all', notificationController.markAllAsRead);
router.patch('/:id/read', validateObjectIdParam, notificationController.markAsRead);

module.exports = router;
