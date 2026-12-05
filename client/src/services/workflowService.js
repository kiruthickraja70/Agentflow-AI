import api from './api';

export const workflowService = {
  getTemplates: async () => {
    const res = await api.get('/workflows/templates');
    return res.data;
  },
  getWorkflows: async () => {
    const res = await api.get('/workflows');
    return res.data;
  },
  createWorkflow: async (data) => {
    const res = await api.post('/workflows', data);
    return res.data;
  },
  updateWorkflow: async (id, data) => {
    const res = await api.put(`/workflows/${id}`, data);
    return res.data;
  },
  deleteWorkflow: async (id) => {
    const res = await api.delete(`/workflows/${id}`);
    return res.data;
  },
  executeWorkflow: async (id, context = {}) => {
    const res = await api.post(`/workflows/${id}/execute?sync=true`, { context });
    return res.data;
  },
  getHistory: async (id) => {
    const res = await api.get(`/workflows/${id}/history`);
    return res.data;
  },
  pauseExecution: async (execId) => {
    const res = await api.post(`/executions/${execId}/pause`);
    return res.data;
  },
  resumeExecution: async (execId) => {
    const res = await api.post(`/executions/${execId}/resume`);
    return res.data;
  },
  cancelExecution: async (execId) => {
    const res = await api.post(`/executions/${execId}/cancel`);
    return res.data;
  },
};

export default workflowService;
