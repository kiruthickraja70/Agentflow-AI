const { signInternalRequest } = require('../utils/hmacSigner');

class AIGatewayService {
  getBaseUrl() {
    return process.env.AI_SERVICE_URL || 'http://localhost:8000';
  }

  async _fetchWithTimeout(url, options, timeoutMs = 15000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        ...options,
        signal: controller.signal,
      });
      return response;
    } finally {
      clearTimeout(timer);
    }
  }

  async analyzeProblem({ problemId, title, description, category, attachments = [] }) {
    try {
      const response = await this._fetchWithTimeout(
        `${this.getBaseUrl()}/api/v1/ai/analyze`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            problem_id: problemId.toString(),
            title,
            description,
            category,
            attachments,
          }),
        },
        15000
      );

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.detail || `AI Service returned HTTP ${response.status}`);
      }

      return await response.json();
    } catch (error) {
      console.error(`[AIGatewayService Error] Failed to contact AI Service: ${error.message}`);
      throw new Error(`AI Analysis Service is currently unavailable: ${error.message}`);
    }
  }

  async generatePlan({ problemId, title, description, category, requirements = [], clarificationAnswers = {} }) {
    try {
      const response = await this._fetchWithTimeout(
        `${this.getBaseUrl()}/api/v1/ai/plan`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            problem_id: problemId.toString(),
            title,
            description,
            category,
            requirements,
            clarification_answers: clarificationAnswers,
          }),
        },
        15000
      );

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.detail || `AI Service returned HTTP ${response.status}`);
      }

      return await response.json();
    } catch (error) {
      console.error(`[AIGatewayService Error] Failed to generate plan: ${error.message}`);
      throw new Error(`AI Planning Service is currently unavailable: ${error.message}`);
    }
  }

  async executeStep(payload, timeoutMs = 30000) {
    const path = '/api/v1/ai/execute-step';
    const bodyString = JSON.stringify(payload);
    const hmacHeaders = signInternalRequest('POST', path, bodyString);

    try {
      const response = await this._fetchWithTimeout(
        `${this.getBaseUrl()}${path}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...hmacHeaders,
          },
          body: bodyString,
        },
        timeoutMs
      );

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.detail || `AI Execution returned HTTP ${response.status}`);
      }

      return await response.json();
    } catch (error) {
      console.error(`[AIGatewayService Error] executeStep failed: ${error.message}`);
      throw new Error(`AI Execution Engine unavailable or failed: ${error.message}`);
    }
  }

  async generateReport(payload, timeoutMs = 15000) {
    const path = '/api/v1/ai/generate-report';
    const bodyString = JSON.stringify(payload);
    const hmacHeaders = signInternalRequest('POST', path, bodyString);

    try {
      const response = await this._fetchWithTimeout(
        `${this.getBaseUrl()}${path}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...hmacHeaders,
          },
          body: bodyString,
        },
        timeoutMs
      );

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.detail || `AI Report returned HTTP ${response.status}`);
      }

      return await response.json();
    } catch (error) {
      console.error(`[AIGatewayService Error] generateReport failed: ${error.message}`);
      throw new Error(`AI Reporting Engine unavailable or failed: ${error.message}`);
    }
  }

  async extractDocument({ filename, mimeType, contentBase64 }, timeoutMs = 30000) {
    const path = '/api/v1/ai/documents/extract';
    const bodyString = JSON.stringify({
      filename,
      mime_type: mimeType,
      content_base64: contentBase64,
    });
    const hmacHeaders = signInternalRequest('POST', path, bodyString);

    try {
      const response = await this._fetchWithTimeout(
        `${this.getBaseUrl()}${path}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...hmacHeaders,
          },
          body: bodyString,
        },
        timeoutMs
      );

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.detail || `AI Document Extraction returned HTTP ${response.status}`);
      }

      return await response.json();
    } catch (error) {
      console.error(`[AIGatewayService Error] extractDocument failed: ${error.message}`);
      throw new Error(`AI Document Extraction Service unavailable or failed: ${error.message}`);
    }
  }

  async _postInternal(path, payload, timeoutMs, label) {
    const bodyString = JSON.stringify(payload);
    const hmacHeaders = signInternalRequest('POST', path, bodyString);

    try {
      const response = await this._fetchWithTimeout(
        `${this.getBaseUrl()}${path}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...hmacHeaders,
          },
          body: bodyString,
        },
        timeoutMs
      );

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.detail || `${label} returned HTTP ${response.status}`);
      }

      return await response.json();
    } catch (error) {
      console.error(`[AIGatewayService Error] ${label} failed: ${error.message}`);
      throw new Error(`${label} unavailable or failed: ${error.message}`);
    }
  }

  async indexDocument(payload, timeoutMs = 60000) {
    return this._postInternal('/api/v1/ai/documents/index', payload, timeoutMs, 'AI Document Indexing');
  }

  async searchDocuments(payload, timeoutMs = 20000) {
    return this._postInternal('/api/v1/ai/documents/search', payload, timeoutMs, 'AI Document Search');
  }

  async deleteDocumentVectors(payload, timeoutMs = 15000) {
    return this._postInternal('/api/v1/ai/documents/delete-vectors', payload, timeoutMs, 'AI Vector Deletion');
  }

  async askDocumentsRag(payload, timeoutMs = 45000) {
    return this._postInternal('/api/v1/ai/documents/rag-query', payload, timeoutMs, 'AI Document RAG');
  }

  async routeAgentTask(payload, timeoutMs = 15000) {
    return this._postInternal('/api/v1/ai/agents/route', payload, timeoutMs, 'AI Agent Router');
  }

  async getAgents(timeoutMs = 10000) {
    const path = '/api/v1/ai/agents';
    const hmacHeaders = signInternalRequest('GET', path, '');
    try {
      const response = await this._fetchWithTimeout(
        `${this.getBaseUrl()}${path}`,
        {
          method: 'GET',
          headers: { ...hmacHeaders },
        },
        timeoutMs
      );
      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.detail || `AI Agents Directory returned HTTP ${response.status}`);
      }
      return await response.json();
    } catch (error) {
      console.error(`[AIGatewayService Error] getAgents failed: ${error.message}`);
      throw new Error(`AI Agents Directory unavailable or failed: ${error.message}`);
    }
  }
}

module.exports = new AIGatewayService();
