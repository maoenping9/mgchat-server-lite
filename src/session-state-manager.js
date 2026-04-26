class SessionStateManager {
  constructor(options = {}) {
    this.sessions = new Map();
    this.preservedKeys = options.preservedKeys || ['lastAccountId', 'lastThreadId', 'lastClawId', 'lastAgentId'];
    this.maxSessions = options.maxSessions || 1000;
  }

  createSession(sessionId, initialData = {}) {
    if (this.sessions.size >= this.maxSessions) {
      this._evictOldest();
    }
    
    const session = {
      id: sessionId,
      createdAt: Date.now(),
      lastActiveAt: Date.now(),
      ...initialData
    };
    
    this.sessions.set(sessionId, session);
    console.log(`[SessionState] Created session: ${sessionId}`);
    return session;
  }

  getSession(sessionId) {
    const session = this.sessions.get(sessionId);
    if (session) {
      session.lastActiveAt = Date.now();
    }
    return session;
  }

  saveState(sessionId) {
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    
    const preserved = {};
    for (const key of this.preservedKeys) {
      if (session[key] !== undefined) {
        preserved[key] = session[key];
      }
    }
    
    console.log(`[SessionState] Saved state for ${sessionId}:`, preserved);
    return preserved;
  }

  restoreState(sessionId, preserved) {
    if (!preserved) return false;
    
    let session = this.sessions.get(sessionId);
    if (!session) {
      session = this.createSession(sessionId);
    }
    
    for (const [key, value] of Object.entries(preserved)) {
      session[key] = value;
    }
    
    console.log(`[SessionState] Restored state for ${sessionId}`);
    return true;
  }

  reset(sessionId) {
    const preserved = this.saveState(sessionId);
    this.sessions.delete(sessionId);
    
    const newSession = this.createSession(sessionId);
    if (preserved) {
      this.restoreState(sessionId, preserved);
    }
    
    console.log(`[SessionState] Reset session: ${sessionId}`);
    return { preserved, newSession };
  }

  setLastRouting(sessionId, accountId, threadId, clawId, agentId) {
    let session = this.sessions.get(sessionId);
    if (!session) {
      session = this.createSession(sessionId);
    }
    
    if (accountId !== undefined) session.lastAccountId = accountId;
    if (threadId !== undefined) session.lastThreadId = threadId;
    if (clawId !== undefined) session.lastClawId = clawId;
    if (agentId !== undefined) session.lastAgentId = agentId;
    
    session.lastActiveAt = Date.now();
    return session;
  }

  getLastRouting(sessionId) {
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    
    return {
      accountId: session.lastAccountId || null,
      threadId: session.lastThreadId || null,
      clawId: session.lastClawId || null,
      agentId: session.lastAgentId || null
    };
  }

  set(sessionId, key, value) {
    let session = this.sessions.get(sessionId);
    if (!session) {
      session = this.createSession(sessionId);
    }
    session[key] = value;
    session.lastActiveAt = Date.now();
    return session;
  }

  get(sessionId, key) {
    const session = this.sessions.get(sessionId);
    return session ? session[key] : undefined;
  }

  delete(sessionId) {
    const existed = this.sessions.delete(sessionId);
    if (existed) {
      console.log(`[SessionState] Deleted session: ${sessionId}`);
    }
    return existed;
  }

  _evictOldest() {
    let oldest = null;
    let oldestTime = Infinity;
    
    for (const [id, session] of this.sessions) {
      if (session.lastActiveAt < oldestTime) {
        oldestTime = session.lastActiveAt;
        oldest = id;
      }
    }
    
    if (oldest) {
      this.sessions.delete(oldest);
      console.log(`[SessionState] Evicted oldest session: ${oldest}`);
    }
  }

  getStats() {
    const stats = {
      total: this.sessions.size,
      maxSessions: this.maxSessions,
      oldestSession: null,
      newestSession: null
    };
    
    let oldest = Infinity;
    let newest = 0;
    
    for (const [id, session] of this.sessions) {
      if (session.createdAt < oldest) {
        oldest = session.createdAt;
        stats.oldestSession = id;
      }
      if (session.createdAt > newest) {
        newest = session.createdAt;
        stats.newestSession = id;
      }
    }
    
    return stats;
  }

  clear() {
    this.sessions.clear();
    console.log('[SessionState] Cleared all sessions');
  }
}

module.exports = { SessionStateManager };
