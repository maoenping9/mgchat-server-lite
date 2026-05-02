const { ConfigManager } = require('./config-manager');
const { HealthMonitor } = require('./health-monitor');
const { MemoryRouter } = require('./memory-router');
const { FormatConverter } = require('./format-converter');
const { ResultAggregator } = require('./result-aggregator');
const { MemoryProClient } = require('./memory-pro-client');
const { OpenVikingClient } = require('../openviking-client');

class MemoryBridge {
  constructor(configPath = null) {
    this.config = new ConfigManager(configPath);
    this.config.load();

    this.converter = new FormatConverter();
    this.aggregator = new ResultAggregator(this.config);

    const ovBaseUrl = this.config.get('backends.openchronicle.baseUrl') ||
      this.config.get('backends.openviking.baseUrl', 'http://localhost:8000');

    let ovClient;
    if (typeof global.openViking !== 'undefined') {
      ovClient = global.openViking;
    } else {
      try {
        const { OpenChronicleClient } = require('./openchronicle-client');
        ovClient = new OpenChronicleClient(ovBaseUrl);
      } catch (e) {
        ovClient = new OpenVikingClient(ovBaseUrl);
      }
    }

    this.backends = {
      openviking: ovClient,
      memoryLancedbPro: new MemoryProClient(this.config)
    };
    
    this.healthMonitor = new HealthMonitor(this.config, this.backends);
    this.router = new MemoryRouter(this.config, this.healthMonitor);
    
    this.initialized = false;
    this.initError = null;
  }

  async init() {
    if (this.initialized) return this;
    
    try {
      this.healthMonitor.start();
      this.initialized = true;
      console.log('[MemoryBridge] Initialized successfully');
      return this;
    } catch (error) {
      console.error('[MemoryBridge] Init error:', error.message);
      this.initError = error;
      this.initialized = true;
      return this;
    }
  }

  async extractMemories(sessionId, messages, options = {}) {
    if (!this.initialized) await this.init();
    
    try {
      const backend = this.router.route({ type: 'extract', scope: options.scope });
      
      if (backend === 'memoryLancedbPro' || backend === 'both') {
        return await this.backends.memoryLancedbPro.extractMemories(messages, options);
      }
      
      return [];
    } catch (error) {
      console.error('[MemoryBridge] Extract error:', error.message);
      return [];
    }
  }

  async searchMemories(query, options = {}) {
    if (!this.initialized) await this.init();
    
    const results = [];
    
    try {
      const backend = this.router.route({ type: 'search', scope: options.scope });
      
      if (backend === 'both' || Array.isArray(backend)) {
        const [ovResults, proResults] = await Promise.allSettled([
          this.searchOpenViking(query, options),
          this.searchMemoryPro(query, options)
        ]);
        
        if (ovResults.status === 'fulfilled') results.push(...ovResults.value);
        if (proResults.status === 'fulfilled') results.push(...proResults.value);
        
        const aggregated = this.aggregator.aggregate(
          results.filter(r => r.source === 'memoryLancedbPro'),
          results.filter(r => r.source === 'openviking'),
          options
        );
        
        if (options.rerank !== false) {
          return await this.aggregator.rerank(aggregated, query, options);
        }
        return aggregated;
      }
      
      if (backend === 'memoryLancedbPro') {
        return await this.searchMemoryPro(query, options);
      }
      
      if (backend === 'openviking') {
        return await this.searchOpenViking(query, options);
      }
      
      return results;
    } catch (error) {
      console.error('[MemoryBridge] Search error:', error.message);
      return [];
    }
  }

  async searchOpenViking(query, options = {}) {
    try {
      const ov = typeof global.openViking !== 'undefined' ? global.openViking : this.backends.openviking;
      const results = await ov.find(query, {
        targetUri: options.scope ? `viking://${options.scope}` : '',
        limit: options.limit || 10
      });

      return (results || []).map(r => ({
        ...r,
        source: 'openviking',
        score: r.score || 0.5
      }));
    } catch (error) {
      console.warn('[MemoryBridge] OpenViking search error:', error.message);
      return [];
    }
  }

  async searchMemoryPro(query, options = {}) {
    try {
      const results = await this.backends.memoryLancedbPro.search(query, options);
      return (results || []).map(r => ({
        ...r,
        source: 'memoryLancedbPro'
      }));
    } catch (error) {
      console.warn('[MemoryBridge] MemoryPro search error:', error.message);
      return [];
    }
  }

  async storeMemory(memory, options = {}) {
    if (!this.initialized) await this.init();
    
    try {
      const backend = this.router.route({ type: 'store', scope: memory.scope });
      
      if (backend === 'memoryLancedbPro') {
        return await this.backends.memoryLancedbPro.store(memory);
      }
      
      return { success: true, backend };
    } catch (error) {
      console.error('[MemoryBridge] Store error:', error.message);
      throw error;
    }
  }

  async getStats() {
    return {
      router: this.router.getStats(),
      health: this.healthMonitor.getStatus(),
      config: {
        mode: this.config.get('mode'),
        features: this.config.get('features')
      },
      initialized: this.initialized,
      initError: this.initError?.message || null
    };
  }

  getHealth() {
    return this.healthMonitor.getStatus();
  }

  close() {
    this.healthMonitor.stop();
    this.config.close();
  }
}

module.exports = { MemoryBridge, ConfigManager, HealthMonitor, MemoryRouter, FormatConverter, ResultAggregator, MemoryProClient };
