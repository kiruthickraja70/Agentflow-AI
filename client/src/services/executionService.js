import api from './api';

export const executionService = {
  async startExecution(problemId) {
    const response = await api.post(`/problems/${problemId}/execute`);
    return response.data;
  },

  async getExecutions(params = {}) {
    const response = await api.get('/executions', { params });
    return response.data;
  },

  async getExecutionById(executionId) {
    const response = await api.get(`/executions/${executionId}`);
    return response.data;
  },

  async getExecutionTimeline(executionId) {
    const response = await api.get(`/executions/${executionId}/timeline`);
    return response.data;
  },

  async pauseExecution(executionId) {
    const response = await api.post(`/executions/${executionId}/pause`);
    return response.data;
  },

  async resumeExecution(executionId) {
    const response = await api.post(`/executions/${executionId}/resume`);
    return response.data;
  },

  async cancelExecution(executionId) {
    const response = await api.post(`/executions/${executionId}/cancel`);
    return response.data;
  },

  async getPendingApproval(executionId) {
    const response = await api.get(`/executions/${executionId}/approval`);
    return response.data;
  },

  async approveStep(executionId, payload) {
    const response = await api.post(`/executions/${executionId}/approve`, payload);
    return response.data;
  },

  async rejectStep(executionId, payload) {
    const response = await api.post(`/executions/${executionId}/reject`, payload);
    return response.data;
  },
};
