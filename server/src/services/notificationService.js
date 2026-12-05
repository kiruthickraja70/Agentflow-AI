const Notification = require('../models/Notification');
const Task = require('../models/Task');

class NotificationService {
  _emit(io, userId, eventName, payload) {
    if (io && userId) {
      io.to(`user_${userId.toString()}`).emit(eventName, payload);
    }
  }

  async createNotification(
    { userId, type = 'system', title, message, relatedEntityType = null, relatedEntityId = null },
    io = null
  ) {
    const notif = await Notification.create({
      userId,
      type,
      title,
      message,
      relatedEntityType,
      relatedEntityId,
    });

    this._emit(io, userId, 'notification_created', notif);
    return notif;
  }

  async getUserNotifications(userId, { unreadOnly = false, limit = 30 } = {}) {
    const query = { userId };
    if (unreadOnly) query.isRead = false;

    const [notifications, unreadCount] = await Promise.all([
      Notification.find(query).sort({ createdAt: -1 }).limit(Math.min(Number(limit) || 30, 100)),
      Notification.countDocuments({ userId, isRead: false }),
    ]);

    return { notifications, unreadCount };
  }

  async markAsRead(notificationId, userId) {
    const notif = await Notification.findOneAndUpdate(
      { _id: notificationId, userId },
      { $set: { isRead: true, readAt: new Date() } },
      { new: true }
    );
    if (!notif) {
      const err = new Error('Notification not found or unauthorized');
      err.statusCode = 404;
      throw err;
    }
    return notif;
  }

  async markAllAsRead(userId) {
    const res = await Notification.updateMany(
      { userId, isRead: false },
      { $set: { isRead: true, readAt: new Date() } }
    );
    return { modifiedCount: res.modifiedCount || 0 };
  }

  async checkAndCreateDeadlineAlerts(userId, io = null) {
    const now = new Date();
    const overdueTasks = await Task.find({
      userId,
      dueDate: { $lt: now },
      status: { $nin: ['Completed'] },
    }).select('_id title dueDate');

    const created = [];
    for (const task of overdueTasks) {
      const existing = await Notification.findOne({
        userId,
        type: 'task_overdue',
        relatedEntityType: 'task',
        relatedEntityId: task._id,
        isRead: false,
      }).select('_id');

      if (!existing) {
        const n = await this.createNotification(
          {
            userId,
            type: 'task_overdue',
            title: 'Task Overdue',
            message: `Task "${task.title}" passed its due date (${new Date(task.dueDate).toLocaleDateString()}).`,
            relatedEntityType: 'task',
            relatedEntityId: task._id,
          },
          io
        );
        created.push(n);
      }
    }
    return created;
  }
}

module.exports = new NotificationService();
