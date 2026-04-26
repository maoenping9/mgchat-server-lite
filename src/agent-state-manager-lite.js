/**
 * 智能体状态管理器 - Lite版本
 * 跟踪智能体工作状态、记忆上下文、任务进度
 * 支持 SQLite 存储
 */

const fs = require('fs');
const path = require('path');
const { SQLiteStore } = require('./sqlite-store');

class AgentStateManager {
  constructor(storageDir, useSQLite = true) {
    this.storageDir = storageDir;
    this.useSQLite = useSQLite;
    this.stateFile = path.join(storageDir, 'agent-states.json');
    this.subagentFile = path.join(storageDir, 'subagent-states.json');
    this.states = new Map();
    this.workingAgents = new Map();
    this.subagents = new Map();
    
    if (useSQLite) {
      const dbPath = path.join(storageDir, 'mgchat-lite.db');
      this.store = new SQLiteStore(dbPath);
      this._loadFromSQLite();
    } else {
      this.loadStates();
      this.loadSubagents();
    }
  }

  _loadFromSQLite() {
    try {
      const allStates = this.store.loadAllAgentStates();
      for (const [key, state] of Object.entries(allStates)) {
        this.states.set(key, state);
      }
      console.log(`[AgentStateManager] 从 SQLite 加载了 ${this.states.size} 个智能体状态`);

      const allSubagents = this.store.loadAllSubagentStates();
      for (const [key, state] of Object.entries(allSubagents)) {
        this.subagents.set(key, state);
      }
      console.log(`[AgentStateManager] 从 SQLite 加载了 ${this.subagents.size} 个子代理状态`);
    } catch (e) {
      console.error(`[AgentStateManager] 从 SQLite 加载失败:`, e.message);
      this._migrateFromJSON();
    }
  }

  _migrateFromJSON() {
    console.log(`[AgentStateManager] 尝试从 JSON 迁移数据...`);
    this.loadStates();
    this.loadSubagents();
    
    if (this.states.size > 0) {
      for (const [key, state] of this.states) {
        this.store.saveAgentState(key, state);
      }
      console.log(`[AgentStateManager] 迁移了 ${this.states.size} 个智能体状态到 SQLite`);
    }
    
    if (this.subagents.size > 0) {
      for (const [key, state] of this.subagents) {
        this.store.saveSubagentState(key, state);
      }
      console.log(`[AgentStateManager] 迁移了 ${this.subagents.size} 个子代理状态到 SQLite`);
    }
  }

  loadStates() {
    if (fs.existsSync(this.stateFile)) {
      try {
        const data = JSON.parse(fs.readFileSync(this.stateFile, 'utf-8'));
        this.states = new Map(Object.entries(data));
        console.log(`[AgentStateManager] 加载了 ${this.states.size} 个智能体状态`);
      } catch (e) {
        console.error(`[AgentStateManager] 加载状态失败:`, e.message);
        this.states = new Map();
      }
    }
  }

  saveStates() {
    if (this.useSQLite && this.store) {
      return;
    }
    const data = Object.fromEntries(this.states);
    fs.writeFileSync(this.stateFile, JSON.stringify(data, null, 2));
  }

  loadSubagents() {
    if (fs.existsSync(this.subagentFile)) {
      try {
        const data = JSON.parse(fs.readFileSync(this.subagentFile, 'utf-8'));
        this.subagents = new Map(Object.entries(data));
        console.log(`[AgentStateManager] 加载了 ${this.subagents.size} 个子代理状态`);
      } catch (e) {
        console.error(`[AgentStateManager] 加载子代理状态失败:`, e.message);
        this.subagents = new Map();
      }
    }
  }

  saveSubagents() {
    if (this.useSQLite && this.store) {
      return;
    }
    const data = Object.fromEntries(this.subagents);
    fs.writeFileSync(this.subagentFile, JSON.stringify(data, null, 2));
  }

  _persistState(key, state) {
    if (this.useSQLite && this.store) {
      this.store.saveAgentState(key, state);
    }
  }

  _persistSubagent(key, state) {
    if (this.useSQLite && this.store) {
      this.store.saveSubagentState(key, state);
    }
  }

  getAgentState(agentId, clawId) {
    const key = `${clawId}:${agentId}`;
    if (!this.states.has(key)) {
      const state = this.createDefaultState(agentId, clawId);
      this.states.set(key, state);
      this._persistState(key, state);
    }
    return this.states.get(key);
  }

  createDefaultState(agentId, clawId) {
    return {
      agentId,
      clawId,
      status: 'idle',
      lastActive: null,
      currentTask: null,
      taskProgress: 0,
      todos: [],
      memoryContext: {
        l0Count: 0,
        l1Topics: 0,
        l2Knowledge: 0
      },
      performance: {
        totalMessages: 0,
        avgResponseTime: 0,
        successRate: 100
      },
      settings: {
        autoMemory: true,
        contextWindow: 10,
        temperature: 0.7
      },
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
  }

  updateStatus(agentId, clawId, status, task = null) {
    const state = this.getAgentState(agentId, clawId);
    state.status = status;
    state.updatedAt = Date.now();
    
    if (status === 'working') {
      state.lastActive = Date.now();
      if (task) {
        state.currentTask = task;
        state.taskProgress = 0;
      }
      this.workingAgents.set(`${clawId}:${agentId}`, {
        startTime: Date.now(),
        task: task
      });
    } else if (status === 'idle' || status === 'completed') {
      if (status === 'completed') {
        state.performance.totalMessages++;
      }
      state.currentTask = null;
      state.taskProgress = 100;
      this.workingAgents.delete(`${clawId}:${agentId}`);
    }
    
    const key = `${clawId}:${agentId}`;
    this.states.set(key, state);
    this._persistState(key, state);
    return state;
  }

 updateProgress(agentId, clawId, progress) {
    const state = this.getAgentState(agentId, clawId);
    state.taskProgress = Math.min(100, Math.max(0, progress));
    state.updatedAt = Date.now();
    const key = `${clawId}:${agentId}`;
    this.states.set(key, state);
    this._persistState(key, state);
    return state;
  }

  
  updateMemoryContext(agentId, clawId, memoryContext) {
    const state = this.getAgentState(agentId, clawId);
    state.memoryContext = {
      l0Count: memoryContext.l0?.count || 0,
      l1Topics: memoryContext.l1?.topics || 0,
      l2Knowledge: memoryContext.l2?.knowledge || 0
    };
    state.updatedAt = Date.now()
    const key = `${clawId}:${agentId}`;
    this.states.set(key, state);
    this._persistState(key, state)
    return state
  }
  
  updatePerformance(agentId, clawId, responseTime, success = true) {
    const state = this.getAgentState(agentId, clawId);
    const perf = state.performance;
    perf.totalMessages++
    perf.avgResponseTime = perf.avgResponseTime === 0 
      ? responseTime 
      : (perf.avgResponseTime * 0.1)
    
    if (!success) {
      perf.successRate = perf.successRate * 0.05
    } else {
      perf.successRate = Math.min(100, perf.successRate + (100 - perf.successRate) * 0.1)
    }
    
    state.updatedAt = Date.now()
    const key = `${clawId}:${agentId}`;
    this.states.set(key, state)
    this._persistState(key, state)
    return state
  }

  updateTodos(agentId, clawId, todos) {
    const state = this.getAgentState(agentId, clawId)
    state.todos = todos || []
    state.updatedAt = Date.now()
    const key = `${clawId}:${agentId}`
    this.states.set(key, state)
    this._persistState(key, state)
    return state
  }

  getTodos(agentId, clawId) {
    const state = this.getAgentState(agentId, clawId)
    return state.todos || []
  }

  updateSettings(agentId, clawId, settings) {
    const state = this.getAgentState(agentId, clawId);
    state.settings = { ...state.settings, ...settings };
    state.updatedAt = Date.now();
    const key = `${clawId}:${agentId}`;
    this.states.set(key, state);
    this._persistState(key, state);
    return state;
  }

  getWorkingAgents() {
    const working = [];
    for (const [key, info] of this.workingAgents) {
      const [clawId, agentId] = key.split(':');
      const state = this.getAgentState(agentId, clawId);
      working.push({
        clawId,
        agentId,
        status: state.status,
        task: state.currentTask,
        progress: state.taskProgress,
        duration: Date.now() - info.startTime
      });
    }
    return working;
  }

  getAllStates() {
    const result = {};
    for (const [key, state] of this.states) {
      result[key] = state;
    }
    return result;
  }

  getStatesByClaw(clawId) {
    const result = {};
    for (const [key, state] of this.states) {
      if (state.clawId === clawId) {
        result[state.agentId] = state;
      }
    }
    return result;
  }

  generateMemoryPrompt(agentId, clawId, memoryContext) {
    const state = this.getAgentState(agentId, clawId);
    
    if (!state.settings.autoMemory || !memoryContext) {
      return '';
    }

    const parts = [];
    
    if (memoryContext.l0?.messages?.length > 0) {
      const recentMessages = memoryContext.l0.messages.slice(-5);
      parts.push(`【近期对话】\n${recentMessages.map(m => 
        `- ${m.role === 'user' ? '用户' : 'AI'}: ${m.content?.substring(0, 100)}`
      ).join('\n')}`);
    }
    
    if (memoryContext.l1?.summary) {
      parts.push(`【对话摘要】\n${memoryContext.l1.summary.substring(0, 200)}`);
    }
    
    if (memoryContext.l1?.topics?.length > 0) {
      parts.push(`【讨论主题】\n${memoryContext.l1.topics.join(', ')}`);
    }
    
    if (memoryContext.l1?.preferences && Object.keys(memoryContext.l1.preferences).length > 0) {
      parts.push(`【用户偏好】\n${Object.entries(memoryContext.l1.preferences)
        .map(([k, v]) => `- ${k}: ${v}`)
        .join('\n')}`);
    }
    
    if (memoryContext.l2?.knowledge?.length > 0) {
      parts.push(`【相关知识】\n${memoryContext.l2.knowledge.slice(0, 3).map(k => 
        `- ${k.content?.substring(0, 100)}`
      ).join('\n')}`);
    }
    
    if (memoryContext.l2?.memories?.length > 0) {
      parts.push(`【长期记忆】\n${memoryContext.l2.memories.slice(0, 5).map(m => 
        `- [${m.category}] ${m.abstract}`
      ).join('\n')}`);
    }

    if (parts.length === 0) {
      return '';
    }

    return `\n\n【记忆上下文】\n${parts.join('\n\n')}\n\n请基于以上记忆上下文进行回复，保持对话的连贯性和个性化。`;
  }

  getStats() {
    let total = 0;
    let working = 0;
    let idle = 0;
    
    for (const state of this.states.values()) {
      total++;
      if (state.status === 'working') {
        working++;
      } else {
        idle++;
      }
    }
    
    return {
      total,
      working,
      idle,
      workingList: this.getWorkingAgents()
    };
  }

  createSubagent(parentAgentId, clawId, subagentConfig) {
    const subagentId = subagentConfig.id || `sub-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    const key = `${clawId}:${parentAgentId}:${subagentId}`;
    
    const subagent = {
      id: subagentId,
      parentAgentId,
      clawId,
      name: subagentConfig.name || `Subagent ${subagentId.substr(0, 8)}`,
      icon: subagentConfig.icon || '🔹',
      status: 'initializing',
      task: subagentConfig.task || null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      metadata: subagentConfig.metadata || {}
    };
    
    this.subagents.set(key, subagent);
    this._persistSubagent(key, subagent);
    console.log(`[AgentStateManager] 创建子代理: ${key}`);
    return subagent;
  }

  updateSubagentStatus(parentAgentId, clawId, subagentId, status, metadata = {}) {
    const key = `${clawId}:${parentAgentId}:${subagentId}`;
    const subagent = this.subagents.get(key);
    
    if (!subagent) {
      console.warn(`[AgentStateManager] 子代理不存在: ${key}`);
      return null;
    }
    
    subagent.status = status;
    subagent.updatedAt = Date.now();
    Object.assign(subagent.metadata, metadata);
    
    if (status === 'completed' || status === 'error' || status === 'terminated') {
      subagent.endedAt = Date.now();
    }
    
    this.subagents.set(key, subagent);
    this._persistSubagent(key, subagent);
    return subagent;
  }

  removeSubagent(parentAgentId, clawId, subagentId) {
    const key = `${clawId}:${parentAgentId}:${subagentId}`;
    const result = this.subagents.delete(key);
    if (result) {
      if (this.useSQLite && this.store) {
        this.store.deleteAgentState(key);
      }
      console.log(`[AgentStateManager] 移除子代理: ${key}`);
    }
    return result;
  }

  getSubagentsByParent(parentAgentId, clawId) {
    const result = [];
    const prefix = `${clawId}:${parentAgentId}:`;
    
    for (const [key, subagent] of this.subagents) {
      if (key.startsWith(prefix)) {
        result.push(subagent);
      }
    }
    
    return result.sort((a, b) => b.createdAt - a.createdAt);
  }

  getAllSubagentsByClaw(clawId) {
    const result = [];
    const prefix = `${clawId}:`;
    
    for (const [key, subagent] of this.subagents) {
      if (key.startsWith(prefix)) {
        result.push(subagent);
      }
    }
    
    return result.sort((a, b) => b.createdAt - a.createdAt);
  }

  getActiveSubagents(parentAgentId, clawId) {
    return this.getSubagentsByParent(parentAgentId, clawId).filter(
      s => ['initializing', 'running', 'working'].includes(s.status)
    );
  }

  cleanupStaleSubagents(maxAgeMs = 3600000) {
    const now = Date.now();
    let cleaned = 0;
    
    for (const [key, subagent] of this.subagents) {
      const isActive = ['initializing', 'running', 'working'].includes(subagent.status);
      const age = now - (subagent.endedAt || subagent.updatedAt);
      
      if (!isActive && age > maxAgeMs) {
        this.subagents.delete(key);
        if (this.useSQLite && this.store) {
          this.store.deleteAgentState(key);
        }
        cleaned++;
      }
    }
    
    if (cleaned > 0) {
      console.log(`[AgentStateManager] 清理了 ${cleaned} 个过期子代理`);
    }
    
    return cleaned;
  }

  close() {
    if (this.store) {
      this.store.close();
    }
  }
}

module.exports = AgentStateManager;
