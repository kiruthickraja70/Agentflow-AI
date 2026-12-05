import api from './api';

export const taskService = {
  getTasks: async (params = {}) => {
    const qs = new URLSearchParams();
    if (params.status) qs.append('status', params.status);
    if (params.priority) qs.append('priority', params.priority);
    if (params.search) qs.append('search', params.search);
    if (params.sortBy) qs.append('sortBy', params.sortBy);
    if (params.order) qs.append('order', params.order);
    const query = qs.toString();
    const res = await api.get(`/tasks${query ? `?${query}` : ''}`);
    return res.data;
  },
  createTask: async (data) => {
    const res = await api.post('/tasks', data);
    return res.data;
  },
  updateTask: async (id, data) => {
    const res = await api.put(`/tasks/${id}`, data);
    return res.data;
  },
  deleteTask: async (id) => {
    const res = await api.delete(`/tasks/${id}`);
    return res.data;
  },
  addComment: async (id, text) => {
    const res = await api.post(`/tasks/${id}/comments`, { text });
    return res.data;
  },
  executeTask: async (id) => {
    const res = await api.post(`/tasks/${id}/execute`);
    return res.data;
  },
};

export default taskService;
