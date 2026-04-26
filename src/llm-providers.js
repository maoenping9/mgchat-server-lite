const https = require('https');
const http = require('http');
const { URL } = require('url');

class BaseLLMProvider {
  constructor(config) {
    this.config = config;
    this.id = config.id;
    this.name = config.name;
    this.enabled = config.enabled !== false;
  }

  async chat(options) {
    throw new Error('chat() must be implemented');
  }

  async stream(options, onChunk) {
    throw new Error('stream() must be implemented');
  }

  isEnabled() {
    return this.enabled;
  }
}

class OpenAICompatibleProvider extends BaseLLMProvider {
  constructor(config) {
    super(config);
    this.apiKey = config.apiKey;
    this.model = config.model;
    this.baseUrl = config.baseUrl || 'https://api.openai.com/v1';
  }

  async chat(options) {
    const messages = options.messages || [];
    const temperature = options.temperature ?? this.config.temperature ?? 0.7;
    const maxTokens = options.max_tokens ?? this.config.maxTokens ?? 4096;
    const model = options.model || this.model;

    const requestBody = {
      model,
      messages,
      temperature,
      max_tokens: maxTokens
    };

    const response = await this._makeRequest('/chat/completions', requestBody);
    
    return {
      content: response.choices[0]?.message?.content || '',
      model: response.model,
      usage: response.usage
    };
  }

  async stream(options, onChunk) {
    const messages = options.messages || [];
    const temperature = options.temperature ?? this.config.temperature ?? 0.7;
    const maxTokens = options.max_tokens ?? this.config.maxTokens ?? 4096;
    const model = options.model || this.model;

    const requestBody = {
      model,
      messages,
      temperature,
      max_tokens: maxTokens,
      stream: true
    };

    let fullContent = '';
    
    await this._makeStreamRequest('/chat/completions', requestBody, (chunk) => {
      const content = chunk.choices?.[0]?.delta?.content || '';
      if (content) {
        fullContent += content;
        if (onChunk) {
          onChunk(content);
        }
      }
    });

    return {
      content: fullContent,
      model
    };
  }

  _makeRequest(endpoint, body) {
    return new Promise((resolve, reject) => {
      const url = new URL(this.baseUrl + endpoint);
      const isHttps = url.protocol === 'https:';
      const lib = isHttps ? https : http;
      
      const options = {
        hostname: url.hostname,
        port: url.port || (isHttps ? 443 : 80),
        path: url.pathname,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.apiKey}`
        }
      };

      const req = lib.request(options, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => {
          try {
            const parsed = JSON.parse(data);
            if (res.statusCode >= 400) {
              reject(new Error(parsed.error?.message || `HTTP ${res.statusCode}`));
            } else {
              resolve(parsed);
            }
          } catch (err) {
            reject(err);
          }
        });
      });

      req.on('error', reject);
      req.write(JSON.stringify(body));
      req.end();
    });
  }

  _makeStreamRequest(endpoint, body, onChunk) {
    return new Promise((resolve, reject) => {
      const url = new URL(this.baseUrl + endpoint);
      const isHttps = url.protocol === 'https:';
      const lib = isHttps ? https : http;
      
      const options = {
        hostname: url.hostname,
        port: url.port || (isHttps ? 443 : 80),
        path: url.pathname,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.apiKey}`,
          'Accept': 'text/event-stream'
        }
      };

      const req = lib.request(options, (res) => {
        let buffer = '';
        
        res.on('data', (chunk) => {
          buffer += chunk.toString();
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';
          
          for (const line of lines) {
            if (line.startsWith('data: ')) {
              const data = line.slice(6);
              if (data === '[DONE]') continue;
              try {
                const parsed = JSON.parse(data);
                onChunk(parsed);
              } catch (e) {
                // 忽略解析错误
              }
            }
          }
        });
        
        res.on('end', () => resolve());
      });

      req.on('error', reject);
      req.write(JSON.stringify(body));
      req.end();
    });
  }
}

class MockProvider extends BaseLLMProvider {
  async chat(options) {
    const lastMessage = options.messages?.slice(-1)[0]?.content || '';
    return {
      content: `[Mock Response] 收到消息: ${lastMessage.substring(0, 100)}...`,
      model: 'mock'
    };
  }

  async stream(options, onChunk) {
    const lastMessage = options.messages?.slice(-1)[0]?.content || '';
    const response = `[Mock Response] 收到消息: ${lastMessage.substring(0, 100)}...`;
    
    for (const char of response) {
      if (onChunk) {
        onChunk(char);
      }
      await new Promise(r => setTimeout(r, 10));
    }
    
    return { content: response, model: 'mock' };
  }
}

class LLMProviderFactory {
  constructor() {
    this.providers = new Map();
  }

  registerProvider(config) {
    let provider;
    
    switch (config.type) {
      case 'openai':
        provider = new OpenAICompatibleProvider(config);
        break;
      case 'mock':
        provider = new MockProvider(config);
        break;
      default:
        provider = new OpenAICompatibleProvider(config);
    }
    
    this.providers.set(config.id, provider);
    return provider;
  }

  registerProviders(configs) {
    for (const config of configs || []) {
      this.registerProvider(config);
    }
  }

  getProvider(id) {
    return this.providers.get(id);
  }

  getAllProviders() {
    return Array.from(this.providers.values());
  }

  getEnabledProviders() {
    return this.getAllProviders().filter(p => p.isEnabled());
  }
}

module.exports = {
  BaseLLMProvider,
  OpenAICompatibleProvider,
  MockProvider,
  LLMProviderFactory
};
