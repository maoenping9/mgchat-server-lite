const GatewayClient = require('./gateway-client');

class GatewayClawConnector {
  constructor(config, onEvent) {
    this.config = config;
    this.onEvent = onEvent;
    this.client = null;
    this.sessions = new Map();
    this.sessionTimeouts = new Map();
    this.SESSION_TIMEOUT = config.sessionTimeout || 300000;
    this.connected = false;
    this.authenticated = false;
    this.connectorId = config.id || 'default';
    
    this._initialize();
  }

  _initialize() {
    this.client = new GatewayClient({
      url: this.config.gatewayUrl,
      token: this.config.token || '',
      deviceId: this.config.deviceId || null,
      deviceKeyPair: this.config.deviceKeyPair || null,
      dataPath: this.config.dataPath || '/tmp',
      requestTimeoutMs: this.config.timeout || 60000,
      heartbeatIntervalMs: this.config.heartbeatInterval || 30000,
      heartbeatTimeoutMs: this.config.heartbeatTimeout || 60000,
      maxMissedHeartbeats: this.config.maxMissedHeartbeats || 3,
      onEvent: (evt) => this._handleEvent(evt),
      onConnect: () => {
        this.connected = true;
        this.authenticated = true;
        console.log(`[GatewayClawConnector:${this.connectorId}] Connected to ${this.config.gatewayUrl}`);
      },
      onDisconnect: () => {
        this.connected = false;
        this.authenticated = false;
        console.log(`[GatewayClawConnector:${this.connectorId}] Disconnected`);
        this._cleanupAllSessions('Connection lost');
      },
      onError: (err) => {
        console.error(`[GatewayClawConnector:${this.connectorId}] Error:`, err.message);
      }
    });
    
    this.client.start();
  }

  _handleEvent(evt) {
    if (evt.event === 'stream_chunk') {
      this._handleStreamChunk(evt.payload);
    } else if (evt.event === 'response') {
      this._handleResponse(evt.payload);
    } else if (evt.event === 'health') {
      this._handleHealth(evt.payload);
    } else if (evt.event === 'agent') {
      this._handleAgentEvent(evt.payload);
    } else {
      if (this.onEvent) {
        this.onEvent(evt);
      }
    }
  }

  _handleStreamChunk(payload) {
    const { thread_id, content, runId } = payload;
    const sessionId = thread_id || runId;
    const session = this.sessions.get(sessionId);
    
    if (session) {
      session.content += content;
      if (session.onChunk) {
        session.onChunk(content);
      }
    }
  }

  _handleResponse(payload) {
    const { thread_id, status, error, runId } = payload;
    const sessionId = thread_id || runId;
    const session = this.sessions.get(sessionId);
    
    if (session) {
      this._clearSessionTimeout(sessionId);
      
      if (status === 'completed' || status === 'done') {
        session.resolve({
          success: true,
          content: session.content
        });
      } else if (status === 'error') {
        session.reject(new Error(error || 'Gateway error'));
      }
      
      this.sessions.delete(sessionId);
    }
  }

  _handleHealth(payload) {
    if (payload?.agents && this.onEvent) {
      this.onEvent({ event: 'health', payload, connectorId: this.connectorId });
    }
  }

  _handleAgentEvent(payload) {
    const { runId, stream, data } = payload;
    
    if (stream === 'content' && data?.content) {
      this._handleStreamChunk({ thread_id: runId, content: data.content });
    } else if (stream === 'end') {
      this._handleResponse({ runId, status: 'completed' });
    } else if (stream === 'error') {
      this._handleResponse({ runId, status: 'error', error: data?.error });
    }
  }

  _setSessionTimeout(sessionId, session) {
    const existingTimeout = this.sessionTimeouts.get(sessionId);
    if (existingTimeout) {
      clearTimeout(existingTimeout);
    }
    
    const timeout = setTimeout(() => {
      if (this.sessions.has(sessionId)) {
        const s = this.sessions.get(sessionId);
        s.reject(new Error('Session timeout'));
        this.sessions.delete(sessionId);
      }
      this.sessionTimeouts.delete(sessionId);
    }, this.SESSION_TIMEOUT);
    
    this.sessionTimeouts.set(sessionId, timeout);
  }

  _clearSessionTimeout(sessionId) {
    const timeout = this.sessionTimeouts.get(sessionId);
    if (timeout) {
      clearTimeout(timeout);
      this.sessionTimeouts.delete(sessionId);
    }
  }

  _cleanupAllSessions(reason) {
    for (const [sessionId, session] of this.sessions) {
      session.reject(new Error(reason));
      this._clearSessionTimeout(sessionId);
    }
    this.sessions.clear();
  }

  async sendAgentMessage(params) {
    if (!this.connected || !this.authenticated) {
      throw new Error('Gateway not connected');
    }

    const threadId = params.threadId || params.sessionId || 
      `thread-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`;

    return new Promise((resolve, reject) => {
      const session = {
        content: '',
        onChunk: params.onChunk,
        resolve,
        reject
      };
      
      this.sessions.set(threadId, session);
      this._setSessionTimeout(threadId, session);

      // 采用 OpenClaw 的 agent 方法
      this.client.request('agent', {
        idempotencyKey: threadId,
        message: params.message,
        agentId: params.agentId || 'main',
        sessionId: threadId,
        memory: params.memory || null
      }).catch(err => {
        this._clearSessionTimeout(threadId);
        this.sessions.delete(threadId);
        reject(err);
      });
    });
  }

  async sendMessage(params) {
    if (!this.connected || !this.authenticated) {
      throw new Error('Gateway not connected');
    }

    const threadId = params.threadId || 
      `thread-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`;

    return new Promise((resolve, reject) => {
      const session = {
        content: '',
        onChunk: params.onChunk,
        resolve,
        reject
      };
      
      this.sessions.set(threadId, session);
      this._setSessionTimeout(threadId, session);

      // IronClaw 使用 message 方法
      this.client.request('message', {
        content: params.message,
        thread_id: threadId
      }).catch(err => {
        this._clearSessionTimeout(threadId);
        this.sessions.delete(threadId);
        reject(err);
      });
    });
  }

  isAvailable() {
    return this.connected && this.authenticated;
  }

  getStatus() {
    return {
      id: this.connectorId,
      connected: this.connected,
      authenticated: this.authenticated,
      activeSessions: this.sessions.size,
      gatewayUrl: this.config.gatewayUrl,
      client: this.client?.getStatus ? this.client.getStatus() : null
    };
  }

  reconnect() {
    if (this.client) {
      this.client.stop();
      this._initialize();
    }
  }

  stop() {
    this._cleanupAllSessions('Connector stopped');
    if (this.client) {
      this.client.stop();
    }
    this.connected = false;
    this.authenticated = false;
  }
}

module.exports = { GatewayClawConnector };
