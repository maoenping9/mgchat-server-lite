const { BaseLLMAdapter } = require('./base-adapter');

class AnthropicAdapter extends BaseLLMAdapter {
  constructor(config) {
    super(config);
    this.apiKey = this._resolveApiKey(config.apiKey);
    this.model = config.model || 'claude-3-opus-20240229';
    this.baseUrl = config.baseUrl || 'https://api.anthropic.com';
  }

  validateConfig() {
    if (!this.apiKey) {
      console.warn(`[AnthropicAdapter] ${this.id}: API key not configured`);
      return false;
    }
    return true;
  }

  async chat(options) {
    const {
      messages,
      temperature = 0.7,
      max_tokens = 4096,
      model = this.model,
      system
    } = options;

    if (!this.apiKey) {
      throw new Error(`Anthropic API key not configured for ${this.id}`);
    }

    const anthropicMessages = this._convertMessages(messages, system);

    try {
      const response = await fetch(`${this.baseUrl}/v1/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': this.apiKey,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
          model,
          messages: anthropicMessages.messages,
          system: anthropicMessages.system,
          max_tokens,
          temperature
        })
      });

      if (!response.ok) {
        const error = await response.text();
        throw new Error(`Anthropic API error: ${response.status} - ${error}`);
      }

      const data = await response.json();
      
      const content = data.content
        .filter(c => c.type === 'text')
        .map(c => c.text)
        .join('');

      return {
        content,
        model: data.model,
        usage: {
          input_tokens: data.usage?.input_tokens,
          output_tokens: data.usage?.output_tokens
        },
        stop_reason: data.stop_reason
      };
    } catch (error) {
      console.error(`[AnthropicAdapter] Chat error:`, error.message);
      throw error;
    }
  }

  async stream(options, onChunk) {
    const {
      messages,
      temperature = 0.7,
      max_tokens = 4096,
      model = this.model,
      system
    } = options;

    if (!this.apiKey) {
      throw new Error(`Anthropic API key not configured for ${this.id}`);
    }

    const anthropicMessages = this._convertMessages(messages, system);

    try {
      const response = await fetch(`${this.baseUrl}/v1/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': this.apiKey,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
          model,
          messages: anthropicMessages.messages,
          system: anthropicMessages.system,
          max_tokens,
          temperature,
          stream: true
        })
      });

      if (!response.ok) {
        const error = await response.text();
        throw new Error(`Anthropic API error: ${response.status} - ${error}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let fullContent = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        const chunk = decoder.decode(value, { stream: true });
        const lines = chunk.split('\n').filter(line => line.trim().startsWith('data:'));

        for (const line of lines) {
          const data = line.replace(/^data:\s*/, '').trim();
          
          try {
            const parsed = JSON.parse(data);
            
            if (parsed.type === 'content_block_delta' && parsed.delta?.text) {
              const delta = parsed.delta.text;
              fullContent += delta;
              if (onChunk) {
                await onChunk(delta, fullContent);
              }
            }
          } catch (e) {
            // Skip invalid JSON
          }
        }
      }

      return { content: fullContent };
    } catch (error) {
      console.error(`[AnthropicAdapter] Stream error:`, error.message);
      throw error;
    }
  }

  _convertMessages(messages, systemPrompt) {
    let system = systemPrompt || '';
    const convertedMessages = [];

    for (const msg of messages) {
      if (msg.role === 'system') {
        system = system ? `${system}\n\n${msg.content}` : msg.content;
      } else if (msg.role === 'user' || msg.role === 'assistant') {
        convertedMessages.push({
          role: msg.role,
          content: msg.content
        });
      }
    }

    return { messages: convertedMessages, system };
  }

  async listModels() {
    return [
      'claude-3-opus-20240229',
      'claude-3-sonnet-20240229',
      'claude-3-haiku-20240307',
      'claude-3-5-sonnet-20241022'
    ];
  }
}

module.exports = { AnthropicAdapter };
