const { BaseLLMAdapter } = require('./base-adapter');

class OllamaAdapter extends BaseLLMAdapter {
  constructor(config) {
    super(config);
    this.baseUrl = config.baseUrl || 'http://localhost:11434';
    this.model = config.model || 'llama3';
  }

  validateConfig() {
    return true;
  }

  async chat(options) {
    const {
      messages,
      temperature = 0.7,
      max_tokens = 4096,
      model = this.model
    } = options;

    try {
      const response = await fetch(`${this.baseUrl}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model,
          messages,
          options: {
            temperature,
            num_predict: max_tokens
          },
          stream: false
        })
      });

      if (!response.ok) {
        const error = await response.text();
        throw new Error(`Ollama API error: ${response.status} - ${error}`);
      }

      const data = await response.json();
      
      return {
        content: data.message?.content || '',
        model: data.model,
        usage: {
          prompt_tokens: data.prompt_eval_count,
          completion_tokens: data.eval_count
        },
        done: data.done
      };
    } catch (error) {
      console.error(`[OllamaAdapter] Chat error:`, error.message);
      throw error;
    }
  }

  async stream(options, onChunk) {
    const {
      messages,
      temperature = 0.7,
      max_tokens = 4096,
      model = this.model
    } = options;

    try {
      const response = await fetch(`${this.baseUrl}/api/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model,
          messages,
          options: {
            temperature,
            num_predict: max_tokens
          },
          stream: true
        })
      });

      if (!response.ok) {
        const error = await response.text();
        throw new Error(`Ollama API error: ${response.status} - ${error}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let fullContent = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        const chunk = decoder.decode(value, { stream: true });
        const lines = chunk.split('\n').filter(line => line.trim());

        for (const line of lines) {
          try {
            const parsed = JSON.parse(line);
            const delta = parsed.message?.content || '';
            
            if (delta) {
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
      console.error(`[OllamaAdapter] Stream error:`, error.message);
      throw error;
    }
  }

  async listModels() {
    try {
      const response = await fetch(`${this.baseUrl}/api/tags`);
      
      if (!response.ok) {
        return [this.model];
      }

      const data = await response.json();
      return data.models?.map(m => m.name) || [this.model];
    } catch {
      return [this.model];
    }
  }

  async pullModel(modelName) {
    try {
      const response = await fetch(`${this.baseUrl}/api/pull`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ name: modelName })
      });

      if (!response.ok) {
        throw new Error(`Failed to pull model: ${response.status}`);
      }

      return { success: true, model: modelName };
    } catch (error) {
      console.error(`[OllamaAdapter] Pull model error:`, error.message);
      throw error;
    }
  }

  async isAvailable() {
    try {
      const response = await fetch(`${this.baseUrl}/api/tags`, {
        method: 'GET',
        signal: AbortSignal.timeout(5000)
      });
      return response.ok;
    } catch {
      return false;
    }
  }
}

module.exports = { OllamaAdapter };
