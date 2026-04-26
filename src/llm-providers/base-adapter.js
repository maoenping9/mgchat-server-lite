class BaseLLMAdapter {
  constructor(config) {
    this.id = config.id;
    this.name = config.name;
    this.type = config.type;
    this.enabled = config.enabled !== false;
    this.config = config;
  }

  async chat(options) {
    throw new Error('chat() must be implemented by subclass');
  }

  async stream(options, onChunk) {
    throw new Error('stream() must be implemented by subclass');
  }

  async listModels() {
    return [this.config.model];
  }

  validateConfig() {
    return true;
  }

  _resolveApiKey(apiKey) {
    if (!apiKey) return null;
    if (apiKey.startsWith('${') && apiKey.endsWith('}')) {
      const envVar = apiKey.slice(2, -1);
      return process.env[envVar] || null;
    }
    return apiKey;
  }

  _buildMessages(systemPrompt, history, userMessage) {
    const messages = [];
    
    if (systemPrompt) {
      messages.push({ role: 'system', content: systemPrompt });
    }
    
    if (history && Array.isArray(history)) {
      for (const msg of history) {
        if (msg.role && msg.content) {
          messages.push({ role: msg.role, content: msg.content });
        }
      }
    }
    
    if (userMessage) {
      messages.push({ role: 'user', content: userMessage });
    }
    
    return messages;
  }

  _extractTextContent(content) {
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      return content
        .filter(c => c.type === 'text')
        .map(c => c.text)
        .join('');
    }
    return '';
  }
}

module.exports = { BaseLLMAdapter };
