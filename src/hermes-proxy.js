const http = require('http');
const https = require('https');
const { URL } = require('url');

class HermesProxy {
  constructor(config = {}) {
    this.baseUrl = config.url || process.env.HERMES_API_URL || 'http://localhost:8642/v1';
    this.apiKey = config.apiKey || process.env.HERMES_API_KEY || '';
    this.defaultModel = config.model || process.env.HERMES_MODEL || '';
    this.enabled = config.enabled !== false;
    this.timeout = config.timeout || 60000;
  }

  async healthCheck() {
    try {
      const response = await this._request(`${this.baseUrl}/models`, {
        method: 'GET',
        headers: this._getHeaders()
      });
      return response.ok;
    } catch (error) {
      return false;
    }
  }

  async chatStream(message, options, onChunk, onDone, onError) {
    const {
      history = [],
      systemPrompt = '',
      model = this.defaultModel,
      temperature,
      maxTokens
    } = options;

    const messages = [];

    if (systemPrompt) {
      messages.push({ role: 'system', content: systemPrompt });
    }

    for (const h of history) {
      if (h.role && h.content) {
        messages.push({
          role: h.role === 'user' ? 'user' : 'assistant',
          content: h.content
        });
      }
    }

    messages.push({ role: 'user', content: message });

    const body = {
      model,
      messages,
      stream: true
    };

    if (temperature !== undefined) body.temperature = temperature;
    if (maxTokens !== undefined) body.max_tokens = maxTokens;

    try {
      const response = await this._request(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          ...this._getHeaders(),
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(body)
      }, true);

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Hermes API ${response.status}: ${errorText}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop();

        for (const line of lines) {
          if (line.startsWith('data: ')) {
            const data = line.slice(6).trim();
            if (data === '[DONE]') continue;

            try {
              const parsed = JSON.parse(data);
              const content = parsed.choices?.[0]?.delta?.content || '';
              if (content && typeof onChunk === 'function') {
                onChunk(content);
              }
            } catch (e) {
              // 忽略解析错误
            }
          }
        }
      }

      if (typeof onDone === 'function') {
        onDone();
      }

    } catch (error) {
      if (typeof onError === 'function') {
        onError(error.message);
      } else {
        throw error;
      }
    }
  }

  async listModels() {
    try {
      const response = await this._request(`${this.baseUrl}/models`, {
        method: 'GET',
        headers: this._getHeaders()
      });

      if (!response.ok) return [];

      const data = await response.json();
      return data.data || [];
    } catch (error) {
      return [];
    }
  }

  async chat(message, options = {}) {
    return new Promise((resolve, reject) => {
      let fullResponse = '';

      this.chatStream(
        message,
        options,
        (chunk) => { fullResponse += chunk; },
        () => resolve(fullResponse),
        (error) => reject(new Error(error))
      );
    });
  }

  _getHeaders() {
    const headers = {};
    if (this.apiKey) {
      headers['Authorization'] = `Bearer ${this.apiKey}`;
    }
    return headers;
  }

  async _request(url, options, isStream = false) {
    const parsedUrl = new URL(url);
    const isHttps = parsedUrl.protocol === 'https:';
    const httpModule = isHttps ? https : http;

    return new Promise((resolve, reject) => {
      const reqOptions = {
        hostname: parsedUrl.hostname,
        port: parsedUrl.port || (isHttps ? 443 : 80),
        path: parsedUrl.pathname + parsedUrl.search,
        method: options.method || 'GET',
        headers: options.headers || {},
        timeout: this.timeout
      };

      const req = httpModule.request(reqOptions, (res) => {
        if (isStream) {
          resolve(res);
        } else {
          let data = '';
          res.on('data', (chunk) => data += chunk);
          res.on('end', () => {
            res.text = () => Promise.resolve(data);
            res.json = () => {
              try { return Promise.resolve(JSON.parse(data)); }
              catch { return Promise.resolve(data); }
            };
            resolve(res);
          });
        }
      });

      req.on('error', reject);
      req.on('timeout', () => {
        req.destroy();
        reject(new Error('Request timeout'));
      });

      if (options.body) {
        req.write(options.body);
      }

      req.end();
    });
  }

  getStatusInfo() {
    return {
      baseUrl: this.baseUrl.replace(/\/v1$/, ''),
      enabled: this.enabled,
      hasApiKey: !!this.apiKey,
      defaultModel: this.defaultModel || '(使用 Hermes 默认)'
    };
  }
}

module.exports = { HermesProxy };
