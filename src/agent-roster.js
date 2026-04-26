/**
 * AgentRoster - Agent 名册管理
 * 借鉴 Control Center agent-roster.ts
 */

class AgentRoster {
  constructor() {
    this.agents = new Map();
    this.skillsIndex = new Map();
    this.capabilitiesIndex = new Map();
  }

  register(agent) {
    const key = `${agent.clawId}:${agent.id}`;
    
    const record = {
      id: agent.id,
      name: agent.name,
      clawId: agent.clawId,
      capabilities: agent.capabilities || [],
      skills: agent.skills || [],
      model: agent.model || null,
      status: 'idle',
      registeredAt: Date.now(),
      lastActiveAt: Date.now(),
      metadata: agent.metadata || {}
    };
    
    this.agents.set(key, record);
    this._indexSkills(record);
    this._indexCapabilities(record);
    
    console.log(`[AgentRoster] Registered: ${key}`);
    return record;
  }

  unregister(agentId, clawId) {
    const key = `${clawId}:${agentId}`;
    const agent = this.agents.get(key);
    
    if (agent) {
      this._removeFromIndex(agent);
      this.agents.delete(key);
      console.log(`[AgentRoster] Unregistered: ${key}`);
      return true;
    }
    
    return false;
  }

  _indexSkills(agent) {
    const key = `${agent.clawId}:${agent.id}`;
    for (const skill of agent.skills) {
      if (!this.skillsIndex.has(skill)) {
        this.skillsIndex.set(skill, new Set());
      }
      this.skillsIndex.get(skill).add(key);
    }
  }

  _indexCapabilities(agent) {
    const key = `${agent.clawId}:${agent.id}`;
    for (const cap of agent.capabilities) {
      if (!this.capabilitiesIndex.has(cap)) {
        this.capabilitiesIndex.set(cap, new Set());
      }
      this.capabilitiesIndex.get(cap).add(key);
    }
  }

  _removeFromIndex(agent) {
    const key = `${agent.clawId}:${agent.id}`;
    
    for (const skill of agent.skills) {
      const skillSet = this.skillsIndex.get(skill);
      if (skillSet) {
        skillSet.delete(key);
        if (skillSet.size === 0) {
          this.skillsIndex.delete(skill);
        }
      }
    }
    
    for (const cap of agent.capabilities) {
      const capSet = this.capabilitiesIndex.get(cap);
      if (capSet) {
        capSet.delete(key);
        if (capSet.size === 0) {
          this.capabilitiesIndex.delete(cap);
        }
      }
    }
  }

  findBySkill(skillName) {
    const agentKeys = this.skillsIndex.get(skillName);
    if (!agentKeys) return [];
    
    return Array.from(agentKeys)
      .map(key => this.agents.get(key))
      .filter(Boolean);
  }

  findByCapability(capability) {
    const agentKeys = this.capabilitiesIndex.get(capability);
    if (!agentKeys) return [];
    
    return Array.from(agentKeys)
      .map(key => this.agents.get(key))
      .filter(Boolean);
  }

  get(agentId, clawId) {
    return this.agents.get(`${clawId}:${agentId}`);
  }

  updateStatus(agentId, clawId, status) {
    const key = `${clawId}:${agentId}`;
    const agent = this.agents.get(key);
    if (agent) {
      agent.status = status;
      agent.lastActiveAt = Date.now();
      return agent;
    }
    return null;
  }

  updateSkills(agentId, clawId, skills) {
    const key = `${clawId}:${agentId}`;
    const agent = this.agents.get(key);
    if (agent) {
      this._removeFromIndex(agent);
      agent.skills = skills;
      this._indexSkills(agent);
      return agent;
    }
    return null;
  }

  getActiveAgents() {
    return Array.from(this.agents.values())
      .filter(a => a.status !== 'offline');
  }

  getByClaw(clawId) {
    return Array.from(this.agents.values())
      .filter(a => a.clawId === clawId);
  }

  getStats() {
    const stats = {
      total: this.agents.size,
      byStatus: {},
      byClaw: {},
      skillCount: this.skillsIndex.size,
      capabilityCount: this.capabilitiesIndex.size
    };
    
    for (const agent of this.agents.values()) {
      stats.byStatus[agent.status] = (stats.byStatus[agent.status] || 0) + 1;
      stats.byClaw[agent.clawId] = (stats.byClaw[agent.clawId] || 0) + 1;
    }
    
    return stats;
  }

  clear() {
    this.agents.clear();
    this.skillsIndex.clear();
    this.capabilitiesIndex.clear();
    console.log('[AgentRoster] Cleared all agents');
  }
}

module.exports = { AgentRoster };
