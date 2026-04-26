const EventEmitter = require('events');

class HealthMonitor extends EventEmitter {
  constructor(config, backends) {
    super();
    this.config = config;
    this.backends = backends;
    this.status = new Map();
    this.checkInterval = null;
    this.consecutiveFailures = new Map();
    this.maxFailures = 3;
  }

  start() {
    const interval = this.config.get('monitoring.healthCheckInterval', 60000);
    this.checkInterval = setInterval(() => this.checkAll(), interval);
    this.checkAllAsync();
    console.log('[HealthMonitor] Started with interval:', interval);
  }

  checkAllAsync() {
    this.checkAll().catch(err => {
      console.error('[HealthMonitor] Check error:', err.message);
    });
  }

  stop() {
    if (this.checkInterval) {
      clearInterval(this.checkInterval);
      this.checkInterval = null;
    }
  }

  async checkAll() {
    for (const [name, backend] of Object.entries(this.backends)) {
      if (!this.config.get(`backends.${name}.enabled`, true)) continue;
      this.checkAsync(name, backend);
    }
  }

  checkAsync(name, backend) {
    this.check(name, backend).catch(err => {
      console.error(`[HealthMonitor] Check ${name} error:`, err.message);
    });
  }

  async check(name, backend) {
    const startTime = Date.now();
    try {
      const healthy = await backend.healthCheck();
      const latency = Date.now() - startTime;
      
      this.status.set(name, {
        healthy,
        latency,
        lastCheck: new Date().toISOString(),
        error: null
      });
      
      this.consecutiveFailures.set(name, 0);
      
      if (!healthy) {
        this.emit('unhealthy', { name, latency });
      }
    } catch (error) {
      const failures = (this.consecutiveFailures.get(name) || 0) + 1;
      this.consecutiveFailures.set(name, failures);
      
      this.status.set(name, {
        healthy: false,
        latency: Date.now() - startTime,
        lastCheck: new Date().toISOString(),
        error: error.message,
        consecutiveFailures: failures
      });
      
      if (failures >= this.maxFailures) {
        this.emit('critical', { name, failures, error: error.message });
      }
      
      this.emit('unhealthy', { name, error: error.message });
    }
  }

  getStatus(name = null) {
    if (name) return this.status.get(name);
    return Object.fromEntries(this.status);
  }

  isHealthy(name) {
    const status = this.status.get(name);
    return status?.healthy ?? false;
  }

  getAvailableBackends() {
    const available = [];
    for (const [name, backend] of Object.entries(this.backends)) {
      if (this.isHealthy(name) && this.config.get(`backends.${name}.enabled`, true)) {
        available.push({
          name,
          priority: this.config.get(`backends.${name}.priority`, 99)
        });
      }
    }
    return available.sort((a, b) => a.priority - b.priority).map(b => b.name);
  }
}

module.exports = { HealthMonitor };
