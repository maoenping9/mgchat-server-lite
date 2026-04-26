const fs = require('fs');
const path = require('path');

class ConfigManager {
  constructor(configPath = null) {
    this.configPath = configPath || process.env.MEMORY_BRIDGE_CONFIG || 
      path.join(__dirname, '../../config/memory-bridge.json');
    this.config = null;
    this.watchers = [];
  }

  load() {
    try {
      if (fs.existsSync(this.configPath)) {
        const content = fs.readFileSync(this.configPath, 'utf8');
        this.config = JSON.parse(content);
      } else {
        this.config = this.getDefaultConfig();
        this.save();
      }
      return this.config;
    } catch (error) {
      console.error('[ConfigManager] Load error:', error.message);
      this.config = this.getDefaultConfig();
      return this.config;
    }
  }

  getDefaultConfig() {
    return {
      version: '1.0.0',
      mode: 'hybrid',
      backends: {
        openviking: {
          enabled: true,
          priority: 2,
          baseUrl: process.env.OPENVIKING_URL || 'http://localhost:9622',
          timeout: 30000,
          retryCount: 3
        },
        memoryLancedbPro: {
          enabled: true,
          priority: 1,
          baseUrl: process.env.MEMORY_PRO_URL || 'http://localhost:18789',
          pluginPath: '~/.openclaw/workspace/plugins/memory-lancedb-pro',
          timeout: 60000,
          retryCount: 2
        }
      },
      routing: {
        extraction: 'memoryLancedbPro',
        search: 'both',
        storage: 'memoryLancedbPro',
        fallback: 'openviking'
      },
      features: {
        smartExtraction: true,
        hybridSearch: true,
        lifecycleManagement: true,
        noiseFilter: true,
        autoDedup: true
      },
      embedding: {
        provider: 'openai-compatible',
        baseUrl: process.env.EMBEDDING_URL || 'http://localhost:9997/v1',
        model: 'bge-small-zh-v1.5'
      },
      extraction: {
        provider: 'openai-compatible',
        baseUrl: process.env.LLM_URL || 'http://localhost:11005/v1',
        model: 'qwen2.5-7b',
        minMessages: 2,
        maxChars: 8000
      },
      search: {
        hybrid: { vectorWeight: 0.6, bm25Weight: 0.4 },
        rerank: { enabled: true, model: 'jina-reranker-v2-base-multilingual' },
        defaultLimit: 10
      },
      lifecycle: {
        enabled: true,
        decayModel: 'weibull',
        tiers: {
          core: { threshold: 0.8, decayRate: 0.01 },
          working: { threshold: 0.5, decayRate: 0.05 },
          peripheral: { threshold: 0.0, decayRate: 0.2 }
        }
      },
      monitoring: {
        healthCheckInterval: 60000,
        metricsEnabled: true,
        alertThreshold: { errorRate: 0.1, latencyMs: 5000 }
      }
    };
  }

  save() {
    try {
      const dir = path.dirname(this.configPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(this.configPath, JSON.stringify(this.config, null, 2));
      return true;
    } catch (error) {
      console.error('[ConfigManager] Save error:', error.message);
      return false;
    }
  }

  get(key, defaultValue = null) {
    if (!this.config) this.load();
    const keys = key.split('.');
    let value = this.config;
    for (const k of keys) {
      if (value && typeof value === 'object' && k in value) {
        value = value[k];
      } else {
        return defaultValue;
      }
    }
    return value;
  }

  set(key, value) {
    if (!this.config) this.load();
    const keys = key.split('.');
    let obj = this.config;
    for (let i = 0; i < keys.length - 1; i++) {
      if (!(keys[i] in obj)) obj[keys[i]] = {};
      obj = obj[keys[i]];
    }
    obj[keys[keys.length - 1]] = value;
    return this.save();
  }

  watch(callback) {
    if (!fs.existsSync(this.configPath)) return;
    const watcher = fs.watch(this.configPath, (eventType) => {
      if (eventType === 'change') {
        console.log('[ConfigManager] Config file changed, reloading...');
        this.load();
        callback(this.config);
      }
    });
    this.watchers.push(watcher);
  }

  close() {
    for (const watcher of this.watchers) watcher.close();
    this.watchers = [];
  }
}

module.exports = { ConfigManager };
