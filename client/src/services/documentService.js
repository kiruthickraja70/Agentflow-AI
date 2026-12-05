import api from './api';

export const documentService = {
  uploadDocument: async (file, onUploadProgress) => {
    const formData = new FormData();
    formData.append('file', file);

    const response = await api.post('/documents/upload', formData, {
      headers: {
        'Content-Type': 'multipart/form-data',
      },
      onUploadProgress,
    });
    return response.data;
  },

  getDocuments: async (filters = {}) => {
    const params = new URLSearchParams();
    if (filters.status) params.append('status', filters.status);
    if (filters.fileFormat) params.append('fileFormat', filters.fileFormat);
    if (filters.indexingStatus) params.append('indexingStatus', filters.indexingStatus);

    const query = params.toString();
    const response = await api.get(`/documents${query ? `?${query}` : ''}`);
    return response.data;
  },

  getDocumentById: async (id) => {
    const response = await api.get(`/documents/${id}`);
    return response.data;
  },

  reindexDocument: async (id) => {
    const response = await api.post(`/documents/${id}/reindex`);
    return response.data;
  },

  searchDocuments: async ({ query, topK = 5, documentId = '' }) => {
    const response = await api.post('/documents/search', {
      query,
      topK,
      documentId: documentId || null,
    });
    return response.data;
  },

  askDocuments: async ({ question, documentIds = [], chatId = null, topK = 5 }) => {
    const response = await api.post('/documents/ask', {
      question,
      documentIds,
      chatId,
      topK,
    });
    return response.data;
  },

  getChats: async () => {
    const response = await api.get('/documents/chats');
    return response.data;
  },

  getChatById: async (chatId) => {
    const response = await api.get(`/documents/chats/${chatId}`);
    return response.data;
  },

  clearChat: async (chatId) => {
    const response = await api.delete(`/documents/chats/${chatId}`);
    return response.data;
  },

  deleteDocument: async (id) => {
    const response = await api.delete(`/documents/${id}`);
    return response.data;
  },
};

export default documentService;
