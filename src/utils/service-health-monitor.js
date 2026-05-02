const http = require('http');

class ServiceHealthMonitor {
  constructor(options = {}) {
    this.services = new Map();
    this.checkInterval = options.checkInterval || 30000;
    this.maxRetries = options.maxRetries || 3;
    this.retryDelay = options.retryDelay || 5000;
    this.notificationCallback = options.onStatusChange || null;
    this.log = options.log || console.log;
    this.isRunning = false;
    this.intervalId = null;
    
    this._defaultServices = [
      {
        name: 'openviking',
        url: 'http://localhost:9622/health',
        critical: true,
        description: 'OpenViking 记忆系统'
      },
      {
        name: 'embedding',
        url: 'http://127.0.0.1:9997/health',
        critical: false,
        description: 'Embedding 向量服务'
      },
      {
        name: 'llm',
        url: 'http://localhost:11005/v1/models',
        critical: true,
        description: 'LLM 模型推理服务'
      },
      {
        name: 'proxy',
        url: 'http://localhost:8016/api/health',
        critical: false,
        description: 'Proxy 代理服务'
      }
    ];
    
    this._initializeDefaultServices();
  }

  _initializeDefaultServices() {
    for (const service of this._defaultServices) {
      this.registerService(service);
    }
  }

  registerService(serviceConfig) {
    const service = {
      name: serviceConfig.name,
      url: serviceConfig.url,
      critical: serviceConfig.critical || false,
      description: serviceConfig.description || '',
      status: 'unknown',
      lastCheck: null,
      lastSuccess: null,
      lastFailure: null,
      consecutiveFailures: 0,
      totalChecks: 0,
      totalSuccesses: 0,
      totalFailures: 0,
      retryCount: 0,
      enabled: true
    };
    
    this.services.set(serviceConfig.name, service);
    this.log('INFO', `[ServiceMonitor] Registered service: ${serviceConfig.name} (${serviceConfig.url})`);
    return service;
  }

  async checkService(serviceName) {
    const service = this.services.get(serviceName);
    if (!service || !service.enabled) {
      return null;
    }
    
    service.lastCheck = Date.now();
    service.totalChecks++;
    
    try {
      const result = await this._makeHealthRequest(service.url);
      
      if (result.success) {
        this._handleServiceSuccess(service);
      } else {
        this._handleServiceFailure(service, result.error);
      }
    } catch (error) {
      this._handleServiceFailure(service, error.message);
    }
    
    return service;
  }

  _makeHealthRequest(url, timeout = 5000) {
    return new Promise((resolve) => {
      const req = http.get(url, { timeout }, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve({ success: true, data: data, statusCode: res.statusCode });
          } else {
            resolve({ success: false, error: `HTTP ${res.statusCode}`, statusCode: res.statusCode });
          }
        });
      });
      
      req.on('error', (error) => {
        resolve({ success: false, error: error.message });
      });
      
      req.on('timeout', () => {
        req.destroy();
        resolve({ success: false, error: 'Request timeout' });
      });
    });
  }

  _handleServiceSuccess(service) {
    const previousStatus = service.status;
    service.status = 'healthy';
    service.lastSuccess = Date.now();
    service.consecutiveFailures = 0;
    service.retryCount = 0;
    service.totalSuccesses++;
    
    if (previousStatus !== 'healthy') {
      this.log('INFO', `[ServiceMonitor] ✅ Service recovered: ${service.name}`);
      this._notifyStatusChange(service, 'recovered');
    }
  }

  _handleServiceFailure(service, error) {
    const previousStatus = service.status;
    service.status = 'unhealthy';
    service.lastFailure = Date.now();
    service.consecutiveFailures++;
    service.totalFailures++;
    
    if (previousStatus === 'healthy' || previousStatus === 'unknown') {
      this.log('WARN', `[ServiceMonitor] ❌ Service down: ${service.name} - ${error}`);
      this._notifyStatusChange(service, 'down');
    }
    
    if (service.critical && service.consecutiveFailures >= this.maxRetries) {
      this.log('ERROR', `[ServiceMonitor] 🚨 Critical service failed: ${service.name} (${service.consecutiveFailures} consecutive failures)`);
      this._notifyStatusChange(service, 'critical_failure');
    }
  }

  _notifyStatusChange(service, changeType) {
    if (this.notificationCallback) {
      try {
        this.notificationCallback({
          service: service.name,
          status: service.status,
          changeType,
          critical: service.critical,
          consecutiveFailures: service.consecutiveFailures,
          timestamp: Date.now()
        });
      } catch (error) {
        this.log('ERROR', `[ServiceMonitor] Notification callback error: ${error.message}`);
      }
    }
  }

  async checkAllServices() {
    const results = {};
    
    for (const [name, service] of this.services) {
      try {
        await this.checkService(name);
        results[name] = {
          status: service.status,
          url: service.url,
          critical: service.critical,
          consecutiveFailures: service.consecutiveFailures,
          uptime: service.lastSuccess ? Date.now() - service.lastSuccess : null
        };
      } catch (error) {
        results[name] = {
          status: 'error',
          error: error.message
        };
      }
    }
    
    return results;
  }

  start() {
    if (this.isRunning) {
      this.log('WARN', '[ServiceMonitor] Already running');
      return;
    }
    
    this.isRunning = true;
    this.log('INFO', '[ServiceMonitor] Starting health checks (interval: ${this.checkInterval}ms)');
    
    this.intervalId = setInterval(async () => {
      try {
        await this.checkAllServices();
      } catch (error) {
        this.log('ERROR', `[ServiceMonitor] Check cycle error: ${error.message}`);
      }
    }, this.checkInterval);
    
    this.checkAllServices();
  }

  stop() {
    if (!this.isRunning) {
      return;
    }
    
    this.isRunning = false;
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    this.log('INFO', '[ServiceMonitor] Stopped');
  }

  getServiceStatus(serviceName) {
    const service = this.services.get(serviceName);
    if (!service) {
      return null;
    }
    return {
      name: service.name,
      status: service.status,
      url: service.url,
      critical: service.critical,
      description: service.description,
      lastCheck: service.lastCheck,
      lastSuccess: service.lastSuccess,
      lastFailure: service.lastFailure,
      consecutiveFailures: service.consecutiveFailures,
      totalChecks: service.totalChecks,
      totalSuccesses: service.totalSuccesses,
      totalFailures: service.totalFailures,
      enabled: service.enabled
    };
  }

  getAllStatuses() {
    const statuses = {};
    for (const [name, service] of this.services) {
      statuses[name] = this.getServiceStatus(name);
    }
    return statuses;
  }

  getSummary() {
    let healthy = 0;
    let unhealthy = 0;
    let unknown = 0;
    let criticalDown = 0;
    
    for (const [, service] of this.services) {
      if (service.status === 'healthy') healthy++;
      else if (service.status === 'unhealthy') {
        unhealthy++;
        if (service.critical) criticalDown++;
      } else unknown++;
    }
    
    return {
      total: this.services.size,
      healthy,
      unhealthy,
      unknown,
      criticalDown,
      overallStatus: criticalDown > 0 ? 'critical' : unhealthy > 0 ? 'warning' : 'healthy'
    };
  }

  enableService(serviceName) {
    const service = this.services.get(serviceName);
    if (service) {
      service.enabled = true;
      this.log('INFO', `[ServiceMonitor] Enabled service: ${serviceName}`);
    }
  }

  disableService(serviceName) {
    const service = this.services.get(serviceName);
    if (service) {
      service.enabled = false;
      this.log('INFO', `[ServiceMonitor] Disabled service: ${serviceName}`);
    }
  }

  updateServiceUrl(serviceName, newUrl) {
    const service = this.services.get(serviceName);
    if (service) {
      service.url = newUrl;
      service.status = 'unknown';
      this.log('INFO', `[ServiceMonitor] Updated ${serviceName} URL to: ${newUrl}`);
    }
  }

  resetStats(serviceName) {
    const service = this.services.get(serviceName);
    if (service) {
      service.totalChecks = 0;
      service.totalSuccesses = 0;
      service.totalFailures = 0;
      service.consecutiveFailures = 0;
      service.retryCount = 0;
      this.log('INFO', `[ServiceMonitor] Reset stats for: ${serviceName}`);
    }
  }
}

module.exports = { ServiceHealthMonitor };
