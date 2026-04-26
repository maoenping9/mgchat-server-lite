const { BaseLLMAdapter } = require('./base-adapter');

class OpenAIAdapter extends BaseLLMAdapter {
  constructor(config) {
    super(config);
    this.apiKey = this._resolveApiKey(config.apiKey);
    this.model = config.model || 'gpt-4-turbo';
    this.baseUrl = config.baseUrl || 'https://api.openai.com/v1';
    this.maxRetries = config.maxRetries || 5;
    this.retryDelay = config.retryDelay || 1000;
    this.tokenUsage = {
      prompt: 0,
      completion: 0,
      total: 0,
      cached: 0
    };
    this.requestCount = 0;
    this.errorCount = 0;
  }

  validateConfig() {
    if (!this.apiKey) {
      console.warn(`[OpenAIAdapter] ${this.id}: API key not configured`);
      return false;
    }
    return true;
  }

  _updateTokenUsage(usage) {
    if (!usage) return;
    this.tokenUsage.prompt += usage.prompt_tokens || 0;
    this.tokenUsage.completion += usage.completion_tokens || 0;
    this.tokenUsage.total += (usage.prompt_tokens || 0) + (usage.completion_tokens || 0);
    this.tokenUsage.cached += usage.cached_tokens || 0;
  }

  _estimateTokens(messages) {
    let total = 0;
    for (const msg of messages) {
      const content = typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content);
      total += Math.ceil(content.length / 4);
    }
    return total;
  }

  _calculateMaxTokens(messages, requestedMax = 4096) {
    const estimated = this._estimateTokens(messages);
    const modelMax = this.model.includes('gpt-4') ? 8192 : 32768;
    return Math.min(requestedMax, modelMax - estimated - 500);
  }

  _isRepetitiveResponse(current, previous) {
    if (!previous || !current) return false;
    if (current === previous) return true;
    const prefix = previous.substring(0, Math.min(100, previous.length));
    if (current.includes(prefix) && current.length > prefix.length * 2) return true;
    return false;
  }

  async _sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  async chat(options) {
    const {
      messages,
      temperature = 0.7,
      max_tokens = 4096,
      model = this.model
    } = options;

    if (!this.apiKey) {
      throw new Error(`OpenAI API key not configured for ${this.id}`);
    }

    let lastError = null;
    let lastResponse = null;
    const calculatedMaxTokens = this._calculateMaxTokens(messages, max_tokens);

    for (let attempt = 0; attempt < this.maxRetries; attempt++) {
      this.requestCount++;
      
      try {
        const response = await fetch(`${this.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${this.apiKey}`
          },
          body: JSON.stringify({
            model,
            messages,
            temperature,
            max_tokens: calculatedMaxTokens
          })
        });

        if (!response.ok) {
          const error = await response.text();
          if (response.status === 429) {
            const retryAfter = response.headers.get('retry-after');
            const delay = retryAfter ? parseInt(retryAfter) * 1000 : this.retryDelay * (attempt + 1);
            console.warn(`[OpenAIAdapter] Rate limited, retrying in ${delay}ms`);
            await this._sleep(delay);
            continue;
          }
          throw new Error(`OpenAI API error: ${response.status} - ${error}`);
        }

        const data = await response.json();
        const content = data.choices[0]?.message?.content || '';

        if (this._isRepetitiveResponse(content, lastResponse)) {
          console.warn(`[OpenAIAdapter] Repetitive response detected, retrying (attempt ${attempt + 1})`);
          lastResponse = content;
          await this._sleep(this.retryDelay * (attempt + 1));
          continue;
        }

        this._updateTokenUsage(data.usage);

        return {
          content,
          model: data.model,
          usage: data.usage,
          finish_reason: data.choices[0]?.finish_reason,
          attempt: attempt + 1
        };
      } catch (error) {
        lastError = error;
        this.errorCount++;
        console.error(`[OpenAIAdapter] Chat error (attempt ${attempt + 1}):`, error.message);
        
        if (attempt < this.maxRetries - 1) {
          await this._sleep(this.retryDelay * (attempt + 1));
        }
      }
    }

    throw lastError || new Error('Max retries exceeded');
  }

  async stream(options, onChunk) {
    const {
      messages,
      temperature = 0.7,
      max_tokens = 4096,
      model = this.model
    } = options;

    if (!this.apiKey) {
      throw new Error(`OpenAI API key not configured for ${this.id}`);
    }

    this.requestCount++;
    const calculatedMaxTokens = this._calculateMaxTokens(messages, max_tokens);

    try {
      const response = await fetch(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.apiKey}`
        },
        body: JSON.stringify({
          model,
          messages,
          temperature,
          max_tokens: calculatedMaxTokens,
          stream: true
        })
      });

      if (!response.ok) {
        const error = await response.text();
        throw new Error(`OpenAI API error: ${response.status} - ${error}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let fullContent = '';
      let tokenCount = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        const chunk = decoder.decode(value, { stream: true });
        const lines = chunk.split('\n').filter(line => line.trim().startsWith('data:'));

        for (const line of lines) {
          const data = line.replace(/^data:\s*/, '').trim();
          if (data === '[DONE]') continue;

          try {
            const parsed = JSON.parse(data);
            const delta = parsed.choices[0]?.delta?.content || '';
            if (delta) {
              fullContent += delta;
              tokenCount++;
              if (onChunk) {
                await onChunk(delta, fullContent);
              }
            }
          } catch (e) {
            // Skip invalid JSON
          }
        }
      }

      this.tokenUsage.completion += tokenCount;

      return { content: fullContent, tokens: tokenCount };
    } catch (error) {
      this.errorCount++;
      console.error(`[OpenAIAdapter] Stream error:`, error.message);
      throw error;
    }
  }

  getTokenUsage() {
    return { ...this.tokenUsage };
  }

  resetTokenUsage() {
    this.tokenUsage = { prompt: 0, completion: 0, total: 0, cached: 0 };
  }

  getStats() {
    return {
      requests: this.requestCount,
      errors: this.errorCount,
      errorRate: this.requestCount > 0 ? (this.errorCount / this.requestCount).toFixed(3) : 0,
      tokens: this.getTokenUsage()
    };
  }

  async listModels() {
    if (!this.apiKey) {
      return [this.model];
    }

    try {
      const response = await fetch(`${this.baseUrl}/models`, {
        headers: {
          'Authorization': `Bearer ${this.apiKey}`
        }
      });

      if (!response.ok) {
        return [this.model];
      }

      const data = await response.json();
      return data.data
        .filter(m => m.id.includes('gpt') || m.id.includes('deepseek') || m.id.includes('qwen'))
        .map(m => m.id)
        .slice(0, 20);
    } catch {
      return [this.model];
    }
  }
}

module.exports = { OpenAIAdapter };
