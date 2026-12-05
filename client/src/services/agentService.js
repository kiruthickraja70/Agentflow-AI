import api from './api';

export const agentService = {
  getAgents: async () => {
    const response = await api.get('/agents');
    return response.data;
  },

  executeAgentTask: async ({ task, preferredAgent = null, context = {} }) => {
    const response = await api.post('/agents/execute', {
      task,
      preferredAgent,
      context,
    });
    return response.data;
  },
};

export default agentService;
