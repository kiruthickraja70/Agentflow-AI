import api from './api';

export const notificationService = {
  getNotifications: async (unreadOnly = false) => {
    const res = await api.get(`/notifications${unreadOnly ? '?unreadOnly=true' : ''}`);
    return res.data;
  },
  checkDeadlines: async () => {
    const res = await api.post('/notifications/check-deadlines');
    return res.data;
  },
  markAsRead: async (id) => {
    const res = await api.patch(`/notifications/${id}/read`);
    return res.data;
  },
  markAllAsRead: async () => {
    const res = await api.patch('/notifications/read-all');
    return res.data;
  },
};

export default notificationService;
