/**
 * AuditTimeline - 审计日志
 * 借鉴 Control Center audit-timeline.ts
 */

class AuditTimeline {
  constructor(options = {}) {
    this.events = [];
    this.maxEvents = options.maxEvents || 10000;
    this.indexes = {
      byAgent: new Map(),
      byClaw: new Map(),
      byType: new Map(),
      byTime: []
    };
    this.eventId = 0;
  }

  record(event) {
    const record = {
      id: `audit-${++this.eventId}-${Date.now().toString(36)}`,
      timestamp: Date.now(),
      type: event.type || 'unknown',
      clawId: event.clawId || null,
      agentId: event.agentId || null,
      action: event.action || null,
      details: event.details || {},
      result: event.result || null,
      error: event.error || null,
      duration: event.duration || null,
      ip: event.ip || null,
      userId: event.userId || null,
      sessionId: event.sessionId || null
    };
    
    this.events.push(record);
    this._indexEvent(record);
    
    if (this.events.length > this.maxEvents) {
      this._evictOldest();
    }
    
    return record;
  }

  _indexEvent(event) {
    if (event.agentId && event.clawId) {
      const key = `${event.clawId}:${event.agentId}`;
      if (!this.indexes.byAgent.has(key)) {
        this.indexes.byAgent.set(key, []);
      }
      this.indexes.byAgent.get(key).push(event.id);
    }
    
    if (event.clawId) {
      if (!this.indexes.byClaw.has(event.clawId)) {
        this.indexes.byClaw.set(event.clawId, []);
      }
      this.indexes.byClaw.get(event.clawId).push(event.id);
    }
    
    if (event.type) {
      if (!this.indexes.byType.has(event.type)) {
        this.indexes.byType.set(event.type, []);
      }
      this.indexes.byType.get(event.type).push(event.id);
    }
    
    this.indexes.byTime.push(event.id);
  }

  _evictOldest() {
    const removed = this.events.shift();
    if (removed) {
      if (removed.agentId && removed.clawId) {
        const agentKey = `${removed.clawId}:${removed.agentId}`;
        const agentEvents = this.indexes.byAgent.get(agentKey);
        if (agentEvents) {
          const idx = agentEvents.indexOf(removed.id);
          if (idx >= 0) agentEvents.splice(idx, 1);
        }
      }
      
      if (removed.clawId) {
        const clawEvents = this.indexes.byClaw.get(removed.clawId);
        if (clawEvents) {
          const idx = clawEvents.indexOf(removed.id);
          if (idx >= 0) clawEvents.splice(idx, 1);
        }
      }
      
      if (removed.type) {
        const typeEvents = this.indexes.byType.get(removed.type);
        if (typeEvents) {
          const idx = typeEvents.indexOf(removed.id);
          if (idx >= 0) typeEvents.splice(idx, 1);
        }
      }
      
      this.indexes.byTime.shift();
    }
  }

  query(options = {}) {
    let results = this.events;
    
    if (options.clawId) {
      const ids = this.indexes.byClaw.get(options.clawId) || [];
      const idSet = new Set(ids);
      results = results.filter(e => idSet.has(e.id));
    }
    
    if (options.agentId && options.clawId) {
      const key = `${options.clawId}:${options.agentId}`;
      const ids = this.indexes.byAgent.get(key) || [];
      const idSet = new Set(ids);
      results = results.filter(e => idSet.has(e.id));
    }
    
    if (options.type) {
      const ids = this.indexes.byType.get(options.type) || [];
      const idSet = new Set(ids);
      results = results.filter(e => idSet.has(e.id));
    }
    
    if (options.types && Array.isArray(options.types)) {
      results = results.filter(e => options.types.includes(e.type));
    }
    
    if (options.startTime) {
      results = results.filter(e => e.timestamp >= options.startTime);
    }
    
    if (options.endTime) {
      results = results.filter(e => e.timestamp <= options.endTime);
    }
    
    if (options.hasError) {
      results = results.filter(e => e.error !== null);
    }
    
    results.sort((a, b) => b.timestamp - a.timestamp);
    
    if (options.limit) {
      results = results.slice(0, options.limit);
    }
    
    if (options.offset) {
      results = results.slice(options.offset);
    }
    
    return results;
  }

  getById(eventId) {
    return this.events.find(e => e.id === eventId) || null;
  }

  getRecent(count = 100) {
    return this.events.slice(-count).reverse();
  }

  getStats() {
    const stats = {
      total: this.events.length,
      byType: {},
      byClaw: {},
      errors: 0,
      oldestTimestamp: null,
      newestTimestamp: null
    };
    
    if (this.events.length > 0) {
      stats.oldestTimestamp = this.events[0].timestamp;
      stats.newestTimestamp = this.events[this.events.length - 1].timestamp;
    }
    
    for (const event of this.events) {
      stats.byType[event.type] = (stats.byType[event.type] || 0) + 1;
      if (event.clawId) {
        stats.byClaw[event.clawId] = (stats.byClaw[event.clawId] || 0) + 1;
      }
      if (event.error) stats.errors++;
    }
    
    return stats;
  }

  getTypes() {
    return Array.from(this.indexes.byType.keys());
  }

  clear() {
    this.events = [];
    this.indexes = {
      byAgent: new Map(),
      byClaw: new Map(),
      byType: new Map(),
      byTime: []
    };
    console.log('[AuditTimeline] Cleared all events');
  }

  exportToJson() {
    return JSON.stringify({
      exportedAt: Date.now(),
      events: this.events,
      stats: this.getStats()
    }, null, 2);
  }
}

module.exports = { AuditTimeline };
