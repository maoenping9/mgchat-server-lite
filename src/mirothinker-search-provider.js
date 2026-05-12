const http = require('http');
const https = require('https');

class MiroThinkerSearchProvider {
  constructor(options = {}) {
    this.apiUrl = options.apiUrl || process.env.MIROTHINKER_API_URL || 'http://localhost:8017';
    this.timeout = options.timeout || 300000;
    this.enabled = options.enabled !== false;
  }

  async search(query, options = {}) {
    if (!this.enabled) {
      return { success: false, error: 'MiroThinker search is disabled', results: [] };
    }

    try {
      console.log('[MiroThinker] Starting search for:', query);
      
      const startResponse = await this._postRequest('/query', {
        question: query,
        stream: false
      });
      
      if (!startResponse.task_id) {
        return { success: false, error: 'Failed to start task', response: startResponse };
      }
      
      const taskId = startResponse.task_id;
      console.log('[MiroThinker] Task started:', taskId);
      
      let result = null;
      const startTime = Date.now();
      
      while (Date.now() - startTime < this.timeout) {
        await this._sleep(5000);
        
        const statusResponse = await this._getRequest(`/result/${taskId}`);
        
        if (statusResponse.status === 'completed') {
          result = statusResponse;
          break;
        } else if (statusResponse.status === 'error') {
          return { success: false, error: statusResponse.error || 'Task failed', results: [] };
        }
        
        console.log('[MiroThinker] Task status:', statusResponse.status);
      }
      
      if (!result) {
        return { success: false, error: 'Task timeout', results: [] };
      }
      
      const answer = result.answer || result.result || '';
      
      return {
        success: true,
        query,
        answer: answer.substring(0, 5000),
        raw: result.result || '',
        taskId
      };
    } catch (error) {
      console.error('[MiroThinker] Search failed:', error.message);
      return { success: false, error: error.message, results: [] };
    }
  }

  async _postRequest(path, data) {
    return new Promise((resolve, reject) => {
      const url = new URL(path, this.apiUrl);
      
      const postData = JSON.stringify(data);
      
      const options = {
        hostname: url.hostname,
        port: url.port || 80,
        path: url.pathname,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(postData)
        }
      };
      
      const req = http.request(options, (res) => {
        let body = '';
        res.on('data', chunk => body += chunk);
        res.on('end', () => {
          try {
            resolve(JSON.parse(body));
          } catch {
            resolve(body);
          }
        });
      });
      
      req.on('error', reject);
      req.write(postData);
      req.end();
    });
  }

  async _getRequest(path) {
    return new Promise((resolve, reject) => {
      const url = new URL(path, this.apiUrl);
      
      const options = {
        hostname: url.hostname,
        port: url.port || 80,
        path: url.pathname,
        method: 'GET'
      };
      
      const req = http.request(options, (res) => {
        let body = '';
        res.on('data', chunk => body += chunk);
        res.on('end', () => {
          try {
            resolve(JSON.parse(body));
          } catch {
            resolve(body);
          }
        });
      });
      
      req.on('error', reject);
      req.end();
    });
  }

  _sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  async healthCheck() {
    try {
      const response = await this._getRequest('/health');
      return response.status === 'ok';
    } catch {
      return false;
    }
  }
}

module.exports = MiroThinkerSearchProvider;
