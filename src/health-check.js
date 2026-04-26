/**
 * HealthCheck - 健康检查
 * 借鉴 Control Center healthz.ts
 */

class HealthCheck {
  constructor(options = {}) {
    this.checks = new Map();
    this.results = new Map();
    this.intervalMs = options.intervalMs || 30000;
    this.timer = null;
    this.lastRunTime = null;
    this.onUnhealthy = options.onUnhealthy || (() => {});
    this.onHealthy = options.onHealthy || (() => {});
  }

  register(name, checkFn, options = {}) {
    this.checks.set(name, {
      fn: checkFn,
      critical: options.critical || false,
      timeout: options.timeout || 5000,
      description: options.description || '',
      enabled: options.enabled !== false
    });
    console.log(`[HealthCheck] Registered: ${name} (critical=${options.critical || false})`);
  }

  unregister(name) {
    this.checks.delete(name);
    this.results.delete(name);
  }

  enable(name) {
    const check = this.checks.get(name);
    if (check) {
      check.enabled = true;
    }
  }

  disable(name) {
    const check = this.checks.get(name);
    if (check) {
      check.enabled = false;
    }
  }

  async runCheck(name) {
    const check = this.checks.get(name);
    if (!check || !check.enabled) return null;
    
    const start = Date.now();
    
    try {
      const result = await Promise.race([
        check.fn(),
        new Promise((_, reject) => 
          setTimeout(() => reject(new Error('Timeout')), check.timeout)
        )
      ]);
      
      return {
        name,
        status: 'healthy',
        critical: check.critical,
        duration: Date.now() - start,
        result,
        timestamp: Date.now(),
        error: null
      };
    } catch (error) {
      return {
        name,
        status: 'unhealthy',
        critical: check.critical,
        duration: Date.now() - start,
        result: null,
        timestamp: Date.now(),
        error: error.message
      };
    }
  }

  async runAll() {
    const results = {};
    let overall = 'healthy';
    let criticalFailures = 0;
    const previousResults = new Map(this.results);
    
    for (const [name] of this.checks) {
      const result = await this.runCheck(name);
      if (result) {
        results[name] = result;
        this.results.set(name, result);
        
        if (result.status === 'unhealthy') {
          if (result.critical) {
            overall = 'unhealthy';
            criticalFailures++;
          }
          
          const prevResult = previousResults.get(name);
          if (!prevResult || prevResult.status === 'healthy') {
            this.onUnhealthy(result);
          }
        } else {
          const prevResult = previousResults.get(name);
          if (prevResult && prevResult.status === 'unhealthy') {
            this.onHealthy(result);
          }
        }
      }
    }
    
    this.lastRunTime = Date.now();
    
    return {
      status: overall,
      checks: results,
      timestamp: Date.now(),
      criticalFailures
    };
  }

  startPeriodic() {
    if (this.timer) {
      clearInterval(this.timer);
    }
    
    this.timer = setInterval(async () => {
      try {
        await this.runAll();
      } catch (e) {
        console.error('[HealthCheck] Periodic check error:', e);
      }
    }, this.intervalMs);
    
    console.log(`[HealthCheck] Started periodic checks every ${this.intervalMs}ms`);
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
      console.log('[HealthCheck] Stopped periodic checks');
    }
  }

  getLastResult(name) {
    return this.results.get(name);
  }

  getStatus() {
    const checks = {};
    let criticalFailures = 0;
    let totalChecks = 0;
    let healthyChecks = 0;
    
    for (const [name, result] of this.results) {
      totalChecks++;
      checks[name] = {
        status: result.status,
        critical: result.critical,
        lastCheck: result.timestamp,
        duration: result.duration,
        error: result.error
      };
      
      if (result.status === 'healthy') {
        healthyChecks++;
      }
      if (result.status === 'unhealthy' && result.critical) {
        criticalFailures++;
      }
    }
    
    return {
      status: criticalFailures > 0 ? 'unhealthy' : 'healthy',
      checks,
      criticalFailures,
      totalChecks,
      healthyChecks,
      lastRunTime: this.lastRunTime,
      isRunning: this.timer !== null
    };
  }

  getCheckNames() {
    return Array.from(this.checks.keys());
  }

  getCriticalChecks() {
    return Array.from(this.checks.entries())
      .filter(([_, check]) => check.critical)
      .map(([name]) => name);
  }
}

module.exports = { HealthCheck };
