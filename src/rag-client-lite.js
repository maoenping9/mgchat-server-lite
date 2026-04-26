const RAG_SERVICE_URL = process.env.RAG_SERVICE_URL || 'http://localhost:29380';

class RAGClient {
  constructor(baseUrl = RAG_SERVICE_URL) {
    this.baseUrl = baseUrl;
    this.timeout = 180000;
  }

  async _request(method, path, data = null) {
    return new Promise((resolve, reject) => {
      const url = new URL(path, this.baseUrl);
      const options = {
        method,
        headers: {
          'Content-Type': 'application/json'
        }
      };

      if (data && (method === 'POST' || method === 'PUT')) {
        options.body = JSON.stringify(data);
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), this.timeout);

      fetch(url, { ...options, signal: controller.signal })
        .then(res => {
          clearTimeout(timeout);
          return res.json();
        })
        .then(json => {
          resolve(json);
        })
        .catch(err => {
          clearTimeout(timeout);
          reject(err);
        });
    });
  }

  async query(queryText, mode = 'mix') {
    try {
      const result = await this._request('GET', `/query?q=${encodeURIComponent(queryText)}`);
      if (result.status === 'ok') {
        return {
          success: true,
          answer: result.results?.answer || JSON.stringify(result.results),
          sources: result.results?.sources || []
        };
      }
      return result;
    } catch (err) {
      console.error('[RAGClient] 查询失败:', err.message);
      return {
        success: false,
        answer: `RAG 查询失败: ${err.message}`,
        sources: []
      };
    }
  }

  async getStatus() {
    try {
      const result = await this._request('GET', '/health');
      if (result.status === 'ok') {
        return {
          status: 'ready',
          service: 'RAG-Anything',
          apiBase: result.api_base,
          model: result.llm_model,
          multimodal: true,
          ragInitialized: result.rag_initialized
        };
      }
      return result;
    } catch (err) {
      console.error('[RAGClient] 获取状态失败:', err.message);
      return {
        status: 'error',
        error: err.message
      };
    }
  }

  async listDocuments() {
    try {
      return { 
        documents: [],
        message: 'RAG-Anything 使用文件上传方式添加文档'
      };
    } catch (err) {
      console.error('[RAGClient] 获取文档列表失败:', err.message);
      return { documents: [] };
    }
  }

  async addDocument(filePath, docId) {
    try {
      const result = await this._request('POST', '/upload', {
        filePath,
        docId
      });
      return {
        success: true,
        message: '文档上传成功',
        ...result
      };
    } catch (err) {
      console.error('[RAGClient] 添加文档失败:', err.message);
      return {
        success: false,
        error: err.message
      };
    }
  }

  async deleteDocument(docId) {
    try {
      return {
        success: true,
        message: '文档删除功能暂不支持'
      };
    } catch (err) {
      console.error('[RAGClient] 删除文档失败:', err.message);
      return {
        success: false,
        error: err.message
      };
    }
  }

  async checkHealth() {
    try {
      const result = await this._request('GET', '/health');
      return result;
    } catch (err) {
      return { status: 'error', error: err.message };
    }
  }
}

const ragClient = new RAGClient();

module.exports = { RAGClient, ragClient };
