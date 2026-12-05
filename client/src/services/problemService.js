import api from './api';

export const problemService = {
  async createProblem(data) {
    const response = await api.post('/problems', data);
    return response.data;
  },

  async getProblems(filter = {}) {
    const response = await api.get('/problems', { params: filter });
    return response.data;
  },

  async getProblemById(id) {
    const response = await api.get(`/problems/${id}`);
    return response.data;
  },

  async analyzeProblem(id) {
    const response = await api.post(`/problems/${id}/analyze`);
    return response.data;
  },

  async planProblem(id, clarificationAnswers = {}) {
    const response = await api.post(`/problems/${id}/plan`, { clarificationAnswers });
    return response.data;
  },

  async approvePlan(id) {
    const response = await api.post(`/problems/${id}/approve`);
    return response.data;
  },
};
