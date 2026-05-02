class MapCleaner {
  constructor(options = {}) {
    this.maps = new Map();
    this.cleanupInterval = options.cleanupInterval || 300000;
    this.defaultMaxAge = options.defaultMaxAge || 3600000;
    this.defaultMaxSize = options.defaultMaxSize || 1000;
    this.log = options.log || console.log;
    this.intervalId = null;
    this.isRunning = false;
    this.stats = { totalCleanups: 0, totalItemsRemoved: 0 };
  }

  register(mapRef, name, options = {}) {
    const config = {
      map: mapRef,
      name: name,
      maxAge: options.maxAge || this.defaultMaxAge,
      maxSize: options.maxSize || this.defaultMaxSize,
      ageKey: options.ageKey || 'timestamp' || 'createdAt' || 'startTime',
      cleanupCallback: options.onCleanup || null
    };
    
    this.maps.set(name, config);
    this.log('INFO', `[MapCleaner] Registered map: ${name} (maxAge=${config.maxAge}ms, maxSize=${config.maxSize})`);
    return config;
  }

  unregister(name) {
    if (this.maps.delete(name)) {
      this.log('INFO', `[MapCleaner] Unregistered map: ${name}`);
    }
  }

  cleanup(name = null) {
    let totalRemoved = 0;
    
    if (name) {
      const config = this.maps.get(name);
      if (config) {
        totalRemoved = this._cleanupSingle(config);
      }
    } else {
      for (const [, config] of this.maps) {
        totalRemoved += this._cleanupSingle(config);
      }
    }
    
    this.stats.totalCleanups++;
    this.stats.totalItemsRemoved += totalRemoved;
    
    return { removed: totalRemoved, stats: { ...this.stats } };
  }

  _cleanupSingle(config) {
    const { map, name, maxAge, maxSize, ageKey, cleanupCallback } = config;
    let removed = 0;
    const now = Date.now();
    
    try {
      if (!(map instanceof Map)) {
        this.log('WARN', `[MapCleaner] ${name} is not a Map instance`);
        return 0;
      }

      const entriesToRemove = [];
      
      for (const [key, value] of map) {
        let itemAge = null;
        
        if (typeof value === 'object' && value !== null) {
          if (value[ageKey]) {
            itemAge = now - new Date(value[ageKey]).getTime();
          } else if (value.startTime) {
            itemAge = now - value.startTime;
          } else if (value.createdAt) {
            itemAge = now - new Date(value.createdAt).getTime();
          } else if (value.timestamp) {
            itemAge = now - new Date(value.timestamp).getTime();
          }
        }
        
        if (itemAge !== null && itemAge > maxAge) {
          entriesToRemove.push({ key, reason: 'expired', age: itemAge });
        }
      }
      
      if (map.size > maxSize) {
        const excess = map.size - maxSize;
        const sortedEntries = Array.from(map.entries()).sort((a, b) => {
          const aTime = a[1][ageKey] || a[1].startTime || a[1].createdAt || a[1].timestamp || 0;
          const bTime = b[1][ageKey] || b[1].startTime || b[1].createdAt || b[1].timestamp || 0;
          return new Date(aTime).getTime() - new Date(bTime).getTime();
        });
        
        for (let i = 0; i < Math.min(excess, sortedEntries.length); i++) {
          const existingEntry = entriesToRemove.find(e => e.key === sortedEntries[i][0]);
          if (!existingEntry) {
            entriesToRemove.push({ key: sortedEntries[i][0], reason: 'overflow' });
          }
        }
      }
      
      for (const { key, reason, age } of entriesToRemove) {
        const value = map.get(key);
        
        if (cleanupCallback) {
          try {
            cleanupCallback(key, value, reason);
          } catch (error) {
            this.log('ERROR', `[MapCleaner] Cleanup callback error for ${name}: ${error.message}`);
          }
        }
        
        map.delete(key);
        removed++;
      }
      
      if (removed > 0) {
        this.log('DEBUG', `[MapCleaner] Cleaned ${name}: removed ${removed} items (${entriesToRemove.filter(e => e.reason === 'expired').length} expired, ${entriesToRemove.filter(e => e.reason === 'overflow').length} overflow)`);
      }
      
    } catch (error) {
      this.log('ERROR', `[MapCleaner] Error cleaning ${name}: ${error.message}`);
    }
    
    return removed;
  }

  start() {
    if (this.isRunning) {
      this.log('WARN', '[MapCleaner] Already running');
      return;
    }
    
    this.isRunning = true;
    this.log('INFO', `[MapCleaner] Starting automatic cleanup (interval: ${this.cleanupInterval}ms)`);
    
    this.intervalId = setInterval(() => {
      try {
        this.cleanup();
      } catch (error) {
        this.log('ERROR', `[MapCleaner] Cleanup cycle error: ${error.message}`);
      }
    }, this.cleanupInterval);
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
    this.log('INFO', '[MapCleaner] Stopped');
  }

  getStats() {
    const mapStats = {};
    
    for (const [name, config] of this.maps) {
      mapStats[name] = {
        size: config.map.size,
        maxAge: config.maxAge,
        maxSize: config.maxSize,
        usagePercent: ((config.map.size / config.maxSize) * 100).toFixed(1) + '%'
      };
    }
    
    return {
      registeredMaps: this.maps.size,
      isRunning: this.isRunning,
      cleanupInterval: this.cleanupInterval,
      ...this.stats,
      maps: mapStats
    };
  }

  getMapInfo(name) {
    const config = this.maps.get(name);
    if (!config) {
      return null;
    }
    
    return {
      name: config.name,
      size: config.map.size,
      maxSize: config.maxSize,
      maxAge: config.maxAge,
      usagePercent: ((config.map.size / config.maxSize) * 100).toFixed(1) + '%'
    };
  }

  forceCleanupAll() {
    return this.cleanup();
  }

  resetStats() {
    this.stats = { totalCleanups: 0, totalItemsRemoved: 0 };
  }
}

module.exports = { MapCleaner };
