const fs = require('fs');
const path = require('path');

const DATA_PATH = process.env.DATA_PATH || '/mnt/mep/mgchat/storage-lite';

const DEFAULT_PROVIDERS = {
  openai: {
    id: 'openai',
    name: 'OpenAI',
    type: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    models: ['gpt-4', 'gpt-4-turbo', 'gpt-4o', 'gpt-3.5-turbo'],
    enabled: true
  },
  anthropic: {
    id: 'anthropic',
    name: 'Anthropic',
    type: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    models: ['claude-3-opus', 'claude-3-sonnet', 'claude-3-haiku'],
    enabled: true
  },
  google: {
    id: 'google',
    name: 'Google AI',
    type: 'google',
    baseUrl: 'https://generativelanguage.googleapis.com/v1',
    models: ['gemini-pro', 'gemini-pro-vision'],
    enabled: true
  },
  azure: {
    id: 'azure',
    name: 'Azure OpenAI',
    type: 'azure',
    baseUrl: '',
    models: [],
    enabled: false
  },
  openrouter: {
    id: 'openrouter',
    name: 'OpenRouter',
    type: 'openrouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    models: [],
    enabled: true
  },
  moonshot: {
    id: 'moonshot',
    name: 'Moonshot (Kimi)',
    type: 'openai-compatible',
    baseUrl: 'https://api.moonshot.cn/v1',
    models: ['moonshot-v1-8k', 'moonshot-v1-32k', 'moonshot-v1-128k'],
    enabled: true
  },
  deepseek: {
    id: 'deepseek',
    name: 'DeepSeek',
    type: 'openai-compatible',
    baseUrl: 'https://api.deepseek.com/v1',
    models: ['deepseek-chat', 'deepseek-coder'],
    enabled: true
  }
};

class ProviderManager {
  constructor() {
    this.providers = new Map();
    this.accounts = new Map();
    this.configPath = path.join(DATA_PATH, 'providers.json');
    this.initialized = false;
  }

  async init() {
    await this.load();
    this.initialized = true;
    return this;
  }

  async load() {
    if (fs.existsSync(this.configPath)) {
      try {
        const data = JSON.parse(fs.readFileSync(this.configPath, 'utf8'));
        
        if (data.providers) {
          for (const provider of data.providers) {
            this.providers.set(provider.id, provider);
          }
        }
        
        if (data.accounts) {
          for (const [providerId, accounts] of Object.entries(data.accounts)) {
            this.accounts.set(providerId, accounts);
          }
        }
      } catch (e) {
        console.error('Failed to load providers config:', e.message);
      }
    }
    
    for (const [id, provider] of Object.entries(DEFAULT_PROVIDERS)) {
      if (!this.providers.has(id)) {
        this.providers.set(id, provider);
      }
    }
    
    this.save();
  }

  save() {
    const data = {
      providers: Array.from(this.providers.values()),
      accounts: Object.fromEntries(this.accounts)
    };
    
    const dir = path.dirname(this.configPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    
    fs.writeFileSync(this.configPath, JSON.stringify(data, null, 2));
  }

  getProviders() {
    return Array.from(this.providers.values());
  }

  getProvider(id) {
    return this.providers.get(id);
  }

  registerProvider(config) {
    const provider = {
      id: config.id,
      name: config.name || config.id,
      type: config.type || 'custom',
      baseUrl: config.baseUrl || '',
      models: config.models || [],
      enabled: config.enabled !== false,
      createdAt: new Date().toISOString()
    };
    
    this.providers.set(provider.id, provider);
    this.save();
    return provider;
  }

  updateProvider(id, updates) {
    const provider = this.providers.get(id);
    if (!provider) return null;
    
    const updated = {
      ...provider,
      ...updates,
      id: provider.id,
      updatedAt: new Date().toISOString()
    };
    
    this.providers.set(id, updated);
    this.save();
    return updated;
  }

  deleteProvider(id) {
    if (DEFAULT_PROVIDERS[id]) {
      return { success: false, error: 'Cannot delete default provider' };
    }
    
    if (!this.providers.has(id)) {
      return { success: false, error: 'Provider not found' };
    }
    
    this.providers.delete(id);
    this.accounts.delete(id);
    this.save();
    return { success: true };
  }

  getAccounts(providerId) {
    return this.accounts.get(providerId) || [];
  }

  addAccount(providerId, account) {
    if (!this.providers.has(providerId)) {
      return { success: false, error: 'Provider not found' };
    }
    
    if (!this.accounts.has(providerId)) {
      this.accounts.set(providerId, []);
    }
    
    const accounts = this.accounts.get(providerId);
    const newAccount = {
      id: account.id || `acc-${Date.now()}`,
      name: account.name || `Account ${accounts.length + 1}`,
      apiKey: account.apiKey,
      enabled: account.enabled !== false,
      priority: account.priority || accounts.length,
      usage: { requests: 0, tokens: 0, cost: 0 },
      createdAt: new Date().toISOString()
    };
    
    accounts.push(newAccount);
    this.save();
    return { success: true, account: newAccount };
  }

  updateAccount(providerId, accountId, updates) {
    const accounts = this.accounts.get(providerId);
    if (!accounts) return { success: false, error: 'No accounts for this provider' };
    
    const index = accounts.findIndex(a => a.id === accountId);
    if (index === -1) return { success: false, error: 'Account not found' };
    
    accounts[index] = {
      ...accounts[index],
      ...updates,
      id: accountId,
      updatedAt: new Date().toISOString()
    };
    
    this.save();
    return { success: true, account: accounts[index] };
  }

  deleteAccount(providerId, accountId) {
    const accounts = this.accounts.get(providerId);
    if (!accounts) return { success: false, error: 'No accounts for this provider' };
    
    const index = accounts.findIndex(a => a.id === accountId);
    if (index === -1) return { success: false, error: 'Account not found' };
    
    accounts.splice(index, 1);
    this.save();
    return { success: true };
  }

  rotateKey(providerId) {
    const accounts = this.accounts.get(providerId);
    if (!accounts || accounts.length === 0) return null;
    
    const available = accounts.filter(a => a.enabled && a.apiKey);
    if (available.length === 0) return null;
    
    available.sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      return a.usage.requests - b.usage.requests;
    });
    
    return available[0];
  }

  recordUsage(providerId, accountId, usage) {
    const accounts = this.accounts.get(providerId);
    if (!accounts) return;
    
    const account = accounts.find(a => a.id === accountId);
    if (account) {
      account.usage.requests += 1;
      account.usage.tokens += usage.tokens || 0;
      account.usage.cost += usage.cost || 0;
      this.save();
    }
  }

  getUsageStats(providerId) {
    const accounts = this.accounts.get(providerId);
    if (!accounts) return { requests: 0, tokens: 0, cost: 0 };
    
    return accounts.reduce((total, acc) => ({
      requests: total.requests + (acc.usage?.requests || 0),
      tokens: total.tokens + (acc.usage?.tokens || 0),
      cost: total.cost + (acc.usage?.cost || 0)
    }), { requests: 0, tokens: 0, cost: 0 });
  }

  getAllUsageStats() {
    const stats = {};
    for (const [providerId] of this.providers) {
      stats[providerId] = this.getUsageStats(providerId);
    }
    return stats;
  }

  testConnection(providerId, accountId) {
    return new Promise(async (resolve) => {
      const provider = this.providers.get(providerId);
      const accounts = this.accounts.get(providerId);
      
      if (!provider) {
        return resolve({ success: false, error: 'Provider not found' });
      }
      
      const account = accounts?.find(a => a.id === accountId);
      if (!account || !account.apiKey) {
        return resolve({ success: false, error: 'Account or API key not found' });
      }
      
      try {
        const https = require('https');
        const http = require('http');
        const client = provider.baseUrl.startsWith('https') ? https : http;
        
        const testUrl = provider.type === 'openai' || provider.type === 'openai-compatible'
          ? `${provider.baseUrl}/models`
          : provider.baseUrl;
        
        const req = client.request(testUrl, {
          method: 'GET',
          headers: {
            'Authorization': `Bearer ${account.apiKey}`,
            'Content-Type': 'application/json'
          },
          timeout: 10000
        }, (res) => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve({ success: true, status: res.statusCode });
          } else if (res.statusCode === 401) {
            resolve({ success: false, error: 'Invalid API key' });
          } else {
            resolve({ success: false, error: `HTTP ${res.statusCode}` });
          }
        });
        
        req.on('error', (e) => {
          resolve({ success: false, error: e.message });
        });
        
        req.on('timeout', () => {
          req.destroy();
          resolve({ success: false, error: 'Connection timeout' });
        });
        
        req.end();
      } catch (e) {
        resolve({ success: false, error: e.message });
      }
    });
  }
}

module.exports = { ProviderManager, DEFAULT_PROVIDERS };
