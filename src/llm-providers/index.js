const { BaseLLMAdapter } = require('./base-adapter');
const { OpenAIAdapter } = require('./openai-adapter');
const { AnthropicAdapter } = require('./anthropic-adapter');
const { OllamaAdapter } = require('./ollama-adapter');

class LLMProviderFactory {
  constructor() {
    this.providers = new Map();
    this.adapterClasses = {
      openai: OpenAIAdapter,
      anthropic: AnthropicAdapter,
      ollama: OllamaAdapter
    };
  }

  registerProvider(config) {
    const AdapterClass = this.adapterClasses[config.type];
    if (!AdapterClass) {
      console.warn(`[LLMProviderFactory] Unknown provider type: ${config.type}`);
      return null;
    }

    const adapter = new AdapterClass(config);
    this.providers.set(config.id, adapter);
    
    console.log(`[LLMProviderFactory] Registered provider: ${config.id} (${config.type})`);
    return adapter;
  }

  registerProviders(configs) {
    for (const config of configs) {
      if (config.enabled !== false) {
        this.registerProvider(config);
      }
    }
  }

  getProvider(providerId) {
    return this.providers.get(providerId);
  }

  getAllProviders() {
    return Array.from(this.providers.values());
  }

  getProviderByIds(providerIds) {
    if (!providerIds || !Array.isArray(providerIds)) {
      return this.getAllProviders();
    }
    return providerIds
      .map(id => this.providers.get(id))
      .filter(Boolean);
  }

  async testProvider(providerId) {
    const provider = this.providers.get(providerId);
    if (!provider) {
      return { success: false, error: 'Provider not found' };
    }

    try {
      const isValid = provider.validateConfig();
      if (!isValid) {
        return { success: false, error: 'Invalid configuration' };
      }

      if (provider.isAvailable) {
        const available = await provider.isAvailable();
        return { success: available, available };
      }

      return { success: true };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }

  async testAllProviders() {
    const results = {};
    for (const [id, provider] of this.providers) {
      results[id] = await this.testProvider(id);
    }
    return results;
  }

  removeProvider(providerId) {
    const removed = this.providers.delete(providerId);
    if (removed) {
      console.log(`[LLMProviderFactory] Removed provider: ${providerId}`);
    }
    return removed;
  }

  clear() {
    this.providers.clear();
    console.log(`[LLMProviderFactory] Cleared all providers`);
  }
}

module.exports = {
  BaseLLMAdapter,
  OpenAIAdapter,
  AnthropicAdapter,
  OllamaAdapter,
  LLMProviderFactory
};
