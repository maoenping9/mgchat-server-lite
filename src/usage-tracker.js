const fs = require('fs');
const path = require('path');

const DATA_PATH = process.env.DATA_PATH || '/mnt/mep/mgchat/storage-lite';

const MODEL_PRICING = {
  'gpt-4': { input: 0.03, output: 0.06 },
  'gpt-4-turbo': { input: 0.01, output: 0.03 },
  'gpt-4-turbo-preview': { input: 0.01, output: 0.03 },
  'gpt-4o': { input: 0.005, output: 0.015 },
  'gpt-4o-mini': { input: 0.00015, output: 0.0006 },
  'gpt-3.5-turbo': { input: 0.0005, output: 0.0015 },
  'gpt-3.5-turbo-16k': { input: 0.003, output: 0.004 },
  'claude-3-opus': { input: 0.015, output: 0.075 },
  'claude-3-opus-20240229': { input: 0.015, output: 0.075 },
  'claude-3-sonnet': { input: 0.003, output: 0.015 },
  'claude-3-sonnet-20240229': { input: 0.003, output: 0.015 },
  'claude-3-haiku': { input: 0.00025, output: 0.00125 },
  'claude-3-haiku-20240307': { input: 0.00025, output: 0.00125 },
  'claude-3-5-sonnet': { input: 0.003, output: 0.015 },
  'claude-3-5-sonnet-20241022': { input: 0.003, output: 0.015 },
  'gemini-pro': { input: 0.00025, output: 0.0005 },
  'gemini-1.5-pro': { input: 0.0035, output: 0.0105 },
  'gemini-1.5-flash': { input: 0.000075, output: 0.0003 },
  'moonshot-v1-8k': { input: 0.012, output: 0.012 },
  'moonshot-v1-32k': { input: 0.024, output: 0.024 },
  'moonshot-v1-128k': { input: 0.06, output: 0.06 },
  'deepseek-chat': { input: 0.0001, output: 0.0002 },
  'deepseek-coder': { input: 0.0001, output: 0.0002 },
  'deepseek-reasoner': { input: 0.00055, output: 0.00219 },
  'default': { input: 0, output: 0 }
};

class UsageTracker {
  constructor() {
    this.dbPath = path.join(DATA_PATH, 'usage.jsonl');
    this.initialized = false;
  }

  init() {
    const dir = path.dirname(this.dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    this.initialized = true;
    return this;
  }

  record(data) {
    const entry = {
      id: `usage-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      timestamp: new Date().toISOString(),
      providerId: data.providerId || 'unknown',
      accountId: data.accountId || null,
      model: data.model || 'unknown',
      inputTokens: data.inputTokens || 0,
      outputTokens: data.outputTokens || 0,
      totalTokens: (data.inputTokens || 0) + (data.outputTokens || 0),
      cost: data.cost || this.calculateCost(data.model, data.inputTokens, data.outputTokens),
      requestId: data.requestId || null,
      sessionId: data.sessionId || null,
      success: data.success !== false
    };
    
    try {
      fs.appendFileSync(this.dbPath, JSON.stringify(entry) + '\n', 'utf8');
    } catch (e) {
      console.error('Failed to record usage:', e.message);
    }
    
    return entry;
  }

  calculateCost(model, inputTokens, outputTokens) {
    const pricing = MODEL_PRICING[model] || MODEL_PRICING['default'];
    const inputCost = (inputTokens / 1000) * pricing.input;
    const outputCost = (outputTokens / 1000) * pricing.output;
    return Math.round((inputCost + outputCost) * 100000) / 100000;
  }

  getStats(options = {}) {
    const {
      providerId,
      accountId,
      model,
      period = 'day',
      limit = 1000
    } = options;
    
    const entries = this.query({ providerId, accountId, model, period, limit });
    
    if (entries.length === 0) {
      return {
        totalRequests: 0,
        totalInputTokens: 0,
        totalOutputTokens: 0,
        totalTokens: 0,
        totalCost: 0,
        avgInputTokens: 0,
        avgOutputTokens: 0,
        successRate: 0,
        byModel: {},
        byProvider: {},
        byDay: []
      };
    }
    
    const stats = {
      totalRequests: entries.length,
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalTokens: 0,
      totalCost: 0,
      successCount: 0,
      byModel: {},
      byProvider: {},
      byDay: {}
    };
    
    for (const entry of entries) {
      stats.totalInputTokens += entry.inputTokens;
      stats.totalOutputTokens += entry.outputTokens;
      stats.totalTokens += entry.totalTokens;
      stats.totalCost += entry.cost;
      if (entry.success) stats.successCount++;
      
      if (!stats.byModel[entry.model]) {
        stats.byModel[entry.model] = { count: 0, tokens: 0, cost: 0 };
      }
      stats.byModel[entry.model].count++;
      stats.byModel[entry.model].tokens += entry.totalTokens;
      stats.byModel[entry.model].cost += entry.cost;
      
      if (!stats.byProvider[entry.providerId]) {
        stats.byProvider[entry.providerId] = { count: 0, tokens: 0, cost: 0 };
      }
      stats.byProvider[entry.providerId].count++;
      stats.byProvider[entry.providerId].tokens += entry.totalTokens;
      stats.byProvider[entry.providerId].cost += entry.cost;
      
      const day = entry.timestamp.split('T')[0];
      if (!stats.byDay[day]) {
        stats.byDay[day] = { count: 0, tokens: 0, cost: 0 };
      }
      stats.byDay[day].count++;
      stats.byDay[day].tokens += entry.totalTokens;
      stats.byDay[day].cost += entry.cost;
    }
    
    stats.avgInputTokens = Math.round(stats.totalInputTokens / entries.length);
    stats.avgOutputTokens = Math.round(stats.totalOutputTokens / entries.length);
    stats.successRate = Math.round((stats.successCount / entries.length) * 100);
    stats.byDay = Object.entries(stats.byDay)
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([date, data]) => ({ date, ...data }));
    
    stats.totalCost = Math.round(stats.totalCost * 100000) / 100000;
    
    return stats;
  }

  query(options = {}) {
    const {
      providerId,
      accountId,
      model,
      period = 'all',
      limit = 1000,
      offset = 0
    } = options;
    
    if (!fs.existsSync(this.dbPath)) {
      return [];
    }
    
    const now = new Date();
    let startDate = null;
    
    switch (period) {
      case 'hour':
        startDate = new Date(now.getTime() - 60 * 60 * 1000);
        break;
      case 'day':
        startDate = new Date(now.getTime() - 24 * 60 * 60 * 1000);
        break;
      case 'week':
        startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        break;
      case 'month':
        startDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        break;
      case 'year':
        startDate = new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000);
        break;
      default:
        startDate = null;
    }
    
    const entries = [];
    
    try {
      const content = fs.readFileSync(this.dbPath, 'utf8');
      const lines = content.trim().split('\n').filter(l => l);
      
      for (const line of lines) {
        try {
          const entry = JSON.parse(line);
          
          if (startDate && new Date(entry.timestamp) < startDate) continue;
          if (providerId && entry.providerId !== providerId) continue;
          if (accountId && entry.accountId !== accountId) continue;
          if (model && entry.model !== model) continue;
          
          entries.push(entry);
        } catch {
          // Skip invalid entries
        }
      }
    } catch (e) {
      console.error('Failed to read usage log:', e.message);
    }
    
    entries.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
    
    return entries.slice(offset, offset + limit);
  }

  getRecentUsage(limit = 50) {
    return this.query({ period: 'day', limit });
  }

  getTopModels(limit = 10) {
    const stats = this.getStats({ period: 'month' });
    return Object.entries(stats.byModel)
      .sort((a, b) => b[1].cost - a[1].cost)
      .slice(0, limit)
      .map(([model, data]) => ({ model, ...data }));
  }

  getTopProviders(limit = 10) {
    const stats = this.getStats({ period: 'month' });
    return Object.entries(stats.byProvider)
      .sort((a, b) => b[1].cost - a[1].cost)
      .slice(0, limit)
      .map(([providerId, data]) => ({ providerId, ...data }));
  }

  getCostTrend(days = 7) {
    const stats = this.getStats({ period: 'month' });
    return stats.byDay.slice(-days);
  }

  clearOldData(daysToKeep = 90) {
    if (!fs.existsSync(this.dbPath)) return { deleted: 0 };
    
    const cutoffDate = new Date(Date.now() - daysToKeep * 24 * 60 * 60 * 1000);
    const entries = [];
    let deleted = 0;
    
    try {
      const content = fs.readFileSync(this.dbPath, 'utf8');
      const lines = content.trim().split('\n').filter(l => l);
      
      for (const line of lines) {
        try {
          const entry = JSON.parse(line);
          if (new Date(entry.timestamp) >= cutoffDate) {
            entries.push(entry);
          } else {
            deleted++;
          }
        } catch {
          // Skip invalid entries
        }
      }
      
      if (deleted > 0) {
        fs.writeFileSync(
          this.dbPath,
          entries.map(e => JSON.stringify(e)).join('\n') + '\n',
          'utf8'
        );
      }
    } catch (e) {
      console.error('Failed to clear old data:', e.message);
    }
    
    return { deleted };
  }

  export(format = 'json') {
    const entries = this.query({ limit: 10000 });
    
    if (format === 'csv') {
      const headers = ['timestamp', 'providerId', 'accountId', 'model', 'inputTokens', 'outputTokens', 'totalTokens', 'cost', 'success'];
      const rows = entries.map(e => headers.map(h => e[h] ?? '').join(','));
      return [headers.join(','), ...rows].join('\n');
    }
    
    return JSON.stringify(entries, null, 2);
  }
}

module.exports = { UsageTracker, MODEL_PRICING };
