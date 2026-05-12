const http = require('http');

class QCCProvider {
  constructor(options = {}) {
    this.apiUrl = options.apiUrl || process.env.QCC_API_URL || 'http://localhost:8020';
    this.timeout = options.timeout || 120000;
    this.enabled = options.enabled !== false;
  }

  async searchCompany(name, options = {}) {
    if (!this.enabled) {
      return { success: false, error: 'QCC is disabled', results: [] };
    }

    try {
      const result = await this._postRequest('/company/search', { name });
      return result;
    } catch (error) {
      console.error('[QCC] Search failed:', error.message);
      return { success: false, error: error.message, results: [] };
    }
  }

  async getShareholders(name) {
    if (!this.enabled) {
      return { success: false, error: 'QCC is disabled' };
    }
    try {
      return await this._postRequest('/company/shareholders', { name });
    } catch (error) {
      return { success: false, error: error.message };
    }
  }

  async getRiskInfo(name, type = 'judicial') {
    if (!this.enabled) {
      return { success: false, error: 'QCC is disabled' };
    }
    try {
      return await this._postRequest('/risk/judicial', { name, type });
    } catch (error) {
      return { success: false, error: error.message };
    }
  }

  async getBoardMembers(name) {
    if (!this.enabled) {
      return { success: false, error: 'QCC is disabled' };
    }
    try {
      return await this._postRequest('/executive/board', { name });
    } catch (error) {
      return { success: false, error: error.message };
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
        },
        timeout: this.timeout
      };
      
      const req = http.request(options, (res) => {
        let body = '';
        res.on('data', chunk => body += chunk);
        res.on('end', () => {
          try {
            resolve(JSON.parse(body));
          } catch {
            resolve({ raw: body });
          }
        });
      });
      
      req.on('error', reject);
      req.on('timeout', () => reject(new Error('Request timeout')));
      req.write(postData);
      req.end();
    });
  }

  async healthCheck() {
    try {
      const response = await this._getRequest('/health');
      return response.status === 'ok';
    } catch {
      return false;
    }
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
}

module.exports = QCCProvider;
