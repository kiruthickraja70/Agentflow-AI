import api from './api';

export const integrationService = {
  getDashboard: async () => {
    const res = await api.get('/integrations');
    return res.data;
  },
  connectGoogle: async (provider) => {
    const res = await api.post(`/integrations/google/${provider}/connect`);
    return res.data;
  },
  disconnect: async (idOrProvider) => {
    const res = await api.post(`/integrations/${idOrProvider}/disconnect`);
    return res.data;
  },
  decideApproval: async (approvalId, { approvalToken, decision }) => {
    const res = await api.post(`/integrations/approvals/${approvalId}`, {
      approvalToken,
      decision,
    });
    return res.data;
  },
  registerExternal: async (payload) => {
    const res = await api.post('/integrations/external', payload);
    return res.data;
  },
};

export default integrationService;
