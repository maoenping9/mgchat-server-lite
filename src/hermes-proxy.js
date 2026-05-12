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
      console.log('[HermesProxy] healthCheck baseUrl:', this.baseUrl);
      const response = await this._request(`${this.baseUrl}/models`, {
        method: 'GET',
        headers: this._getHeaders()
      });
      console.log('[HermesProxy] healthCheck response status:', response.statusCode);
      return response.statusCode >= 200 && response.statusCode < 300;
    } catch (error) {
      console.log('[HermesProxy] healthCheck error:', error.message);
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

    console.log('[HermesProxy] chatStream 开始:', { messageLength: message.length, historyLength: history.length, model });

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

    console.log('[HermesProxy] 发送到API的messages数量:', messages.length);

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
              console.log('[HermesProxy] 收到chunk:', { contentLength: content.length, contentPreview: content.substring(0, 50) });
              if (content && typeof onChunk === 'function') {
                onChunk(content);
              }
            } catch (e) {
              console.log('[HermesProxy] 解析chunk失败:', e.message);
            }
          }
        }
      }

      if (typeof onDone === 'function') {
        onDone();
      } else if (typeof onError === 'function') {
        onError('Hermes 响应异常：未收到有效内容');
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
        const statusCode = res.statusCode;
        res.ok = statusCode >= 200 && statusCode < 300;
        res.status = statusCode;

        if (isStream) {
          // 真正的流式处理：直接创建 Web ReadableStream，不缓冲
          const { Readable } = require('stream');
          res.body = Readable.toWeb(res);
          resolve(res);
          return;
        }

        // 非流式：收集数据后解析
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const data = Buffer.concat(chunks).toString();
          res.text = () => Promise.resolve(data);
          res.json = () => {
            try { return Promise.resolve(JSON.parse(data)); }
            catch { return Promise.resolve(data); }
          };
          resolve(res);
        });
      });

      req.on('error', (err) => {
        console.log(`[HermesProxy] _request error: ${err.message}`);
        reject(err);
      });
      req.on('timeout', () => {
        console.log(`[HermesProxy] _request timeout for ${url}`);
        req.destroy();
        reject(new Error(`Request timeout (${this.timeout}ms) for ${url}`));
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
