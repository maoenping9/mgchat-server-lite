const EventEmitter = require('events');

class MemoryRouter extends EventEmitter {
  constructor(config, healthMonitor) {
    super();
    this.config = config;
    this.healthMonitor = healthMonitor;
    this.operationCounts = new Map();
  }

  route(operation) {
    const { type, scope, options = {} } = operation;
    const routing = this.config.get('routing', {});
    const availableBackends = this.healthMonitor.getAvailableBackends();
    
    if (availableBackends.length === 0) {
      throw new Error('No available backends');
    }

    let backend;
    switch (type) {
      case 'extract':
        backend = routing.extraction;
        break;
      case 'search':
        backend = routing.search === 'both' ? 'both' : routing.search;
        break;
      case 'store':
        backend = routing.storage;
        break;
      case 'delete':
        backend = routing.storage;
        break;
      case 'list':
        backend = routing.storage;
        break;
      default:
        backend = availableBackends[0];
    }

    if (backend === 'both') {
      return availableBackends;
    }

    if (!availableBackends.includes(backend)) {
      console.warn(`[MemoryRouter] Primary backend ${backend} not available, using fallback`);
      backend = routing.fallback;
      if (!availableBackends.includes(backend)) {
        backend = availableBackends[0];
      }
    }

    this.operationCounts.set(backend, (this.operationCounts.get(backend) || 0) + 1);
    return backend;
  }

  async fallback(operation, error, backends) {
    const { type } = operation;
    const routing = this.config.get('routing', {});
    const fallbackBackend = routing.fallback;
    
    console.warn(`[MemoryRouter] Fallback triggered for ${type}:`, error.message);
    
    const availableBackends = this.healthMonitor.getAvailableBackends();
    
    if (availableBackends.includes(fallbackBackend)) {
      this.emit('fallback', { operation: type, from: backends, to: fallbackBackend, error: error.message });
      return fallbackBackend;
    }
    
    for (const backend of availableBackends) {
      if (backend !== backends) {
        this.emit('fallback', { operation: type, from: backends, to: backend, error: error.message });
        return backend;
      }
    }
    
    throw new Error('No fallback backend available');
  }

  getAvailableBackends() {
    return this.healthMonitor.getAvailableBackends();
  }

  getStats() {
    return {
      operations: Object.fromEntries(this.operationCounts),
      backends: this.healthMonitor.getStatus()
    };
  }
}

module.exports = { MemoryRouter };
