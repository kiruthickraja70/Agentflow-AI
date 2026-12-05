const notificationService = require('../services/notificationService');

const getNotifications = async (req, res, next) => {
  try {
    const unreadOnly = req.query.unreadOnly === 'true';
    const result = await notificationService.getUserNotifications(req.user._id, {
      unreadOnly,
      limit: req.query.limit,
    });
    res.status(200).json({ success: true, ...result });
  } catch (error) {
    next(error);
  }
};

const checkDeadlineAlerts = async (req, res, next) => {
  try {
    const created = await notificationService.checkAndCreateDeadlineAlerts(
      req.user._id,
      req.app.get('io')
    );
    res.status(200).json({ success: true, createdCount: created.length, data: created });
  } catch (error) {
    next(error);
  }
};

const markAsRead = async (req, res, next) => {
  try {
    const notif = await notificationService.markAsRead(req.params.id, req.user._id);
    res.status(200).json({ success: true, data: notif });
  } catch (error) {
    next(error);
  }
};

const markAllAsRead = async (req, res, next) => {
  try {
    const result = await notificationService.markAllAsRead(req.user._id);
    res.status(200).json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  getNotifications,
  checkDeadlineAlerts,
  markAsRead,
  markAllAsRead,
};
