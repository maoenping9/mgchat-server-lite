/**
 * BudgetTracker - 预算治理
 * 借鉴 Control Center budget-governance.ts
 */

class BudgetTracker {
  constructor(options = {}) {
    this.limits = options.limits || {};
    this.usage = new Map();
    this.alertThresholds = options.alertThresholds || [0.5, 0.8, 0.95];
    this.onAlert = options.onAlert || (() => {});
    this.alertedThresholds = new Map();
  }

  setLimit(clawId, agentId, limit) {
    const key = `${clawId}:${agentId}`;
    this.limits[key] = {
      dailyTokens: limit.dailyTokens || Infinity,
      dailyRequests: limit.dailyRequests || Infinity,
      monthlyTokens: limit.monthlyTokens || Infinity,
      monthlyCost: limit.monthlyCost || Infinity,
      ...limit
    };
    console.log(`[BudgetTracker] Set limit for ${key}:`, this.limits[key]);
  }

  removeLimit(clawId, agentId) {
    const key = `${clawId}:${agentId}`;
    delete this.limits[key];
  }

  recordUsage(clawId, agentId, usage) {
    const key = `${clawId}:${agentId}`;
    const today = new Date().toISOString().split('T')[0];
    const month = today.substring(0, 7);
    
    if (!this.usage.has(key)) {
      this.usage.set(key, {
        daily: {},
        monthly: {}
      });
    }
    
    const record = this.usage.get(key);
    
    if (!record.daily[today]) {
      record.daily[today] = { tokens: 0, requests: 0, cost: 0 };
    }
    record.daily[today].tokens += usage.tokens || 0;
    record.daily[today].requests += 1;
    record.daily[today].cost += usage.cost || 0;
    
    if (!record.monthly[month]) {
      record.monthly[month] = { tokens: 0, requests: 0, cost: 0 };
    }
    record.monthly[month].tokens += usage.tokens || 0;
    record.monthly[month].requests += 1;
    record.monthly[month].cost += usage.cost || 0;
    
    this._checkThresholds(key, record, today, month);
    
    return this.getUsage(clawId, agentId);
  }

  _checkThresholds(key, record, today, month) {
    const limit = this.limits[key];
    if (!limit) return;
    
    const dailyUsage = record.daily[today] || { tokens: 0, requests: 0, cost: 0 };
    const monthlyUsage = record.monthly[month] || { tokens: 0, requests: 0, cost: 0 };
    
    const checks = [
      { type: 'daily_tokens', current: dailyUsage.tokens, limit: limit.dailyTokens },
      { type: 'daily_requests', current: dailyUsage.requests, limit: limit.dailyRequests },
      { type: 'monthly_tokens', current: monthlyUsage.tokens, limit: limit.monthlyTokens },
      { type: 'monthly_cost', current: monthlyUsage.cost, limit: limit.monthlyCost }
    ];
    
    for (const check of checks) {
      if (check.limit === Infinity) continue;
      
      const ratio = check.current / check.limit;
      
      for (const threshold of this.alertThresholds) {
        if (ratio >= threshold && ratio < threshold + 0.05) {
          const alertKey = `${key}:${check.type}:${threshold}`;
          
          if (!this.alertedThresholds.has(alertKey)) {
            this.alertedThresholds.set(alertKey, Date.now());
            
            this.onAlert({
              key,
              type: check.type,
              threshold,
              current: check.current,
              limit: check.limit,
              ratio: ratio.toFixed(2)
            });
          }
        }
      }
    }
  }

  getUsage(clawId, agentId) {
    const key = `${clawId}:${agentId}`;
    const record = this.usage.get(key);
    const limit = this.limits[key];
    
    const today = new Date().toISOString().split('T')[0];
    const month = today.substring(0, 7);
    
    const dailyUsage = record?.daily[today] || { tokens: 0, requests: 0, cost: 0 };
    const monthlyUsage = record?.monthly[month] || { tokens: 0, requests: 0, cost: 0 };
    
    return {
      daily: dailyUsage,
      monthly: monthlyUsage,
      limit: limit || null,
      percentUsed: limit ? {
        dailyTokens: limit.dailyTokens !== Infinity ? (dailyUsage.tokens / limit.dailyTokens * 100).toFixed(1) : 0,
        dailyRequests: limit.dailyRequests !== Infinity ? (dailyUsage.requests / limit.dailyRequests * 100).toFixed(1) : 0,
        monthlyTokens: limit.monthlyTokens !== Infinity ? (monthlyUsage.tokens / limit.monthlyTokens * 100).toFixed(1) : 0,
        monthlyCost: limit.monthlyCost !== Infinity ? (monthlyUsage.cost / limit.monthlyCost * 100).toFixed(1) : 0
      } : null
    };
  }

  canProceed(clawId, agentId) {
    const key = `${clawId}:${agentId}`;
    const limit = this.limits[key];
    if (!limit) return { allowed: true };
    
    const usage = this.getUsage(clawId, agentId);
    
    if (usage.daily.tokens >= limit.dailyTokens) {
      return { allowed: false, reason: 'daily_token_limit_exceeded', current: usage.daily.tokens, limit: limit.dailyTokens };
    }
    if (usage.daily.requests >= limit.dailyRequests) {
      return { allowed: false, reason: 'daily_request_limit_exceeded', current: usage.daily.requests, limit: limit.dailyRequests };
    }
    if (usage.monthly.tokens >= limit.monthlyTokens) {
      return { allowed: false, reason: 'monthly_token_limit_exceeded', current: usage.monthly.tokens, limit: limit.monthlyTokens };
    }
    if (usage.monthly.cost >= limit.monthlyCost) {
      return { allowed: false, reason: 'monthly_cost_limit_exceeded', current: usage.monthly.cost, limit: limit.monthlyCost };
    }
    
    return { allowed: true };
  }

  getAllLimits() {
    return { ...this.limits };
  }

  getAllUsage() {
    const result = {};
    for (const [key, record] of this.usage) {
      result[key] = this.getUsage(key.split(':')[0], key.split(':')[1]);
    }
    return result;
  }

  cleanupOldData() {
    const today = new Date().toISOString().split('T')[0];
    const currentMonth = today.substring(0, 7);
    
    for (const [key, record] of this.usage) {
      for (const date of Object.keys(record.daily)) {
        if (date !== today) {
          delete record.daily[date];
        }
      }
      for (const month of Object.keys(record.monthly)) {
        if (month !== currentMonth) {
          delete record.monthly[month];
        }
      }
    }
    
    const oneDayAgo = Date.now() - 86400000;
    for (const [key, timestamp] of this.alertedThresholds) {
      if (timestamp < oneDayAgo) {
        this.alertedThresholds.delete(key);
      }
    }
    
    console.log('[BudgetTracker] Cleaned up old data');
  }

  resetDailyUsage(clawId, agentId) {
    const key = `${clawId}:${agentId}`;
    const record = this.usage.get(key);
    if (record) {
      const today = new Date().toISOString().split('T')[0];
      record.daily[today] = { tokens: 0, requests: 0, cost: 0 };
    }
  }
}

module.exports = { BudgetTracker };
