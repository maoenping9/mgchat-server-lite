class CapabilityRegistry {
  constructor(options = {}) {
    this.capabilities = new Map();
    this.agentCapabilities = new Map();
    this.tags = new Map();
    this.categories = new Map();
    this.initialized = false;
  }

  register(capability) {
    if (!capability.id) {
      throw new Error('Capability must have an id');
    }

    const entry = {
      id: capability.id,
      name: capability.name || capability.id,
      description: capability.description || '',
      type: capability.type || 'tool',
      category: capability.category || 'general',
      tags: capability.tags || [],
      handler: capability.handler || null,
      endpoint: capability.endpoint || null,
      permissions: capability.permissions || [],
      metadata: capability.metadata || {},
      enabled: capability.enabled !== false,
      registeredAt: Date.now()
    };

    this.capabilities.set(entry.id, entry);

    for (const tag of entry.tags) {
      if (!this.tags.has(tag)) {
        this.tags.set(tag, new Set());
      }
      this.tags.get(tag).add(entry.id);
    }

    if (!this.categories.has(entry.category)) {
      this.categories.set(entry.category, new Set());
    }
    this.categories.get(entry.category).add(entry.id);

    return entry;
  }

  unregister(capabilityId) {
    const capability = this.capabilities.get(capabilityId);
    if (!capability) return false;

    for (const tag of capability.tags) {
      const tagSet = this.tags.get(tag);
      if (tagSet) {
        tagSet.delete(capabilityId);
        if (tagSet.size === 0) {
          this.tags.delete(tag);
        }
      }
    }

    const categorySet = this.categories.get(capability.category);
    if (categorySet) {
      categorySet.delete(capabilityId);
      if (categorySet.size === 0) {
        this.categories.delete(capability.category);
      }
    }

    this.capabilities.delete(capabilityId);
    return true;
  }

  get(capabilityId) {
    return this.capabilities.get(capabilityId);
  }

  findByTag(tag) {
    const ids = this.tags.get(tag);
    if (!ids) return [];
    return Array.from(ids).map(id => this.capabilities.get(id)).filter(Boolean);
  }

  findByCategory(category) {
    const ids = this.categories.get(category);
    if (!ids) return [];
    return Array.from(ids).map(id => this.capabilities.get(id)).filter(Boolean);
  }

  findByTags(tags, mode = 'any') {
    if (!Array.isArray(tags)) tags = [tags];
    
    const results = new Map();
    
    for (const tag of tags) {
      const capabilities = this.findByTag(tag);
      for (const cap of capabilities) {
        if (mode === 'any') {
          results.set(cap.id, cap);
        } else if (mode === 'all') {
          const count = results.get(cap.id)?.matchCount || 0;
          results.set(cap.id, { ...cap, matchCount: count + 1 });
        }
      }
    }
    
    if (mode === 'all') {
      return Array.from(results.values())
        .filter(cap => cap.matchCount === tags.length)
        .map(({ matchCount, ...cap }) => cap);
    }
    
    return Array.from(results.values());
  }

  search(query, options = {}) {
    const { type, category, tags, limit = 50 } = options;
    const queryLower = query.toLowerCase();
    const results = [];

    for (const cap of this.capabilities.values()) {
      if (type && cap.type !== type) continue;
      if (category && cap.category !== category) continue;
      if (!cap.enabled) continue;

      let score = 0;
      
      if (cap.id.toLowerCase().includes(queryLower)) score += 10;
      if (cap.name.toLowerCase().includes(queryLower)) score += 8;
      if (cap.description.toLowerCase().includes(queryLower)) score += 5;
      
      for (const tag of cap.tags) {
        if (tag.toLowerCase().includes(queryLower)) score += 3;
      }

      if (score > 0) {
        results.push({ ...cap, score });
      }
    }

    results.sort((a, b) => b.score - a.score);
    return results.slice(0, limit);
  }

  grantToAgent(agentId, clawId, capabilityIds, permissions = {}) {
    const key = `${clawId}:${agentId}`;
    
    if (!this.agentCapabilities.has(key)) {
      this.agentCapabilities.set(key, new Map());
    }
    
    const agentCaps = this.agentCapabilities.get(key);
    
    for (const capId of (Array.isArray(capabilityIds) ? capabilityIds : [capabilityIds])) {
      const capability = this.capabilities.get(capId);
      if (!capability) continue;
      
      agentCaps.set(capId, {
        capabilityId: capId,
        permissions: permissions[capId] || capability.permissions,
        grantedAt: Date.now()
      });
    }
    
    return this.getAgentCapabilities(agentId, clawId);
  }

  revokeFromAgent(agentId, clawId, capabilityIds) {
    const key = `${clawId}:${agentId}`;
    const agentCaps = this.agentCapabilities.get(key);
    
    if (!agentCaps) return false;
    
    for (const capId of (Array.isArray(capabilityIds) ? capabilityIds : [capabilityIds])) {
      agentCaps.delete(capId);
    }
    
    return true;
  }

  getAgentCapabilities(agentId, clawId) {
    const key = `${clawId}:${agentId}`;
    const agentCaps = this.agentCapabilities.get(key);
    
    if (!agentCaps) return [];
    
    return Array.from(agentCaps.entries()).map(([id, grant]) => ({
      ...this.capabilities.get(id),
      ...grant
    })).filter(cap => cap && cap.enabled);
  }

  checkAgentPermission(agentId, clawId, capabilityId, action) {
    const key = `${clawId}:${agentId}`;
    const agentCaps = this.agentCapabilities.get(key);
    
    if (!agentCaps) return { allowed: false, reason: 'No capabilities granted' };
    
    const grant = agentCaps.get(capabilityId);
    if (!grant) return { allowed: false, reason: 'Capability not granted to agent' };
    
    const capability = this.capabilities.get(capabilityId);
    if (!capability || !capability.enabled) {
      return { allowed: false, reason: 'Capability not available' };
    }
    
    if (!action || grant.permissions.includes(action) || grant.permissions.includes('*')) {
      return { allowed: true, capability, grant };
    }
    
    return { allowed: false, reason: `Action '${action}' not permitted` };
  }

  getTags() {
    return Array.from(this.tags.keys());
  }

  getCategories() {
    return Array.from(this.categories.keys());
  }

  getStats() {
    const stats = {
      totalCapabilities: this.capabilities.size,
      totalAgents: this.agentCapabilities.size,
      tags: this.tags.size,
      categories: this.categories.size,
      byType: {},
      byCategory: {}
    };

    for (const cap of this.capabilities.values()) {
      stats.byType[cap.type] = (stats.byType[cap.type] || 0) + 1;
    }

    for (const [category, ids] of this.categories) {
      stats.byCategory[category] = ids.size;
    }

    return stats;
  }

  export() {
    return {
      capabilities: Array.from(this.capabilities.values()),
      agentCapabilities: Array.from(this.agentCapabilities.entries()).map(([key, caps]) => ({
        agentKey: key,
        capabilities: Array.from(caps.entries()).map(([id, grant]) => ({
          capabilityId: id,
          ...grant
        }))
      })),
      exportedAt: new Date().toISOString()
    };
  }

  import(data) {
    if (data.capabilities) {
      for (const cap of data.capabilities) {
        if (!this.capabilities.has(cap.id)) {
          this.register(cap);
        }
      }
    }

    if (data.agentCapabilities) {
      for (const agentCap of data.agentCapabilities) {
        const [clawId, agentId] = agentCap.agentKey.split(':');
        for (const cap of agentCap.capabilities) {
          this.grantToAgent(agentId, clawId, cap.capabilityId, { [cap.capabilityId]: cap.permissions });
        }
      }
    }

    return this.getStats();
  }

  clear() {
    this.capabilities.clear();
    this.agentCapabilities.clear();
    this.tags.clear();
    this.categories.clear();
  }
}

module.exports = { CapabilityRegistry };
