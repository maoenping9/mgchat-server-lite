const WebSocket = require('ws');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { EnhancedHeartbeat } = require('./enhanced-heartbeat');
const { GatewayReconnectStrategy } = require('./gateway-reconnect');

const SENSITIVE_KEYS = ['token', 'password', 'secret', 'apiKey', 'authorization', 'auth', 'credential'];

function sanitizeForLog(obj, depth = 0) {
  if (depth > 3) return '[MAX_DEPTH]';
  if (obj === null || obj === undefined) return obj;
  if (typeof obj !== 'object') return obj;
  
  const sanitized = Array.isArray(obj) ? [] : {};
  for (const key of Object.keys(obj)) {
    const lowerKey = key.toLowerCase();
    if (SENSITIVE_KEYS.some(sk => lowerKey.includes(sk))) {
      sanitized[key] = '[REDACTED]';
    } else if (typeof obj[key] === 'object' && obj[key] !== null) {
      sanitized[key] = sanitizeForLog(obj[key], depth + 1);
    } else {
      sanitized[key] = obj[key];
    }
  }
  return sanitized;
}

function generateId() {
  return Math.random().toString(36).substring(2, 15) + Date.now().toString(36);
}

class GatewayClient {
  constructor(options) {
    this.url = options.url || 'ws://127.0.0.1:18789';
    this.token = options.token || '';
    this.password = options.password || '';
    this.clientName = options.clientName || 'mgchat-lite';
    this.clientVersion = options.clientVersion || '1.0.0';
    this.role = options.role || 'operator';
    this.scopes = options.scopes || ['operator.admin', 'operator.write'];
    this.deviceId = options.deviceId || null;
    this.deviceKeyPair = options.deviceKeyPair || null;
    this.dataPath = options.dataPath || '/tmp';
    
    this._loadOrGenerateDeviceKey();
    
    this.methodAllowlist = new Set([
      'connect', 'status', 'agent',
      'chat.send', 'chat.abort', 'chat.history',
      'agents.create', 'agents.update', 'agents.list',
      'sessions.list', 'sessions.preview', 'sessions.patch',
      'config.get', 'models.list',
      'message',
      'cron.list', 'cron.run', 'cron.add', 'cron.remove',
      'skill_install_result'
    ]);
    
    this.ws = null;
    this.connected = false;
    this.authenticated = false;
    this.pending = new Map();
    this.requestTimers = new Map();
    this.messageId = 0;
    this.nonce = null;
    this.backoffMs = 1000;
    this.maxBackoffMs = 30000;
    this.closed = false;
    this.reconnectTimer = null;
    this.tickTimer = null;
    this.tickIntervalMs = 30000;
    
    this.requestTimeoutMs = options.requestTimeoutMs || 60000;
    this.maxPendingRequests = options.maxPendingRequests || 100;
    
    this.heartbeat = new EnhancedHeartbeat({
      intervalMs: options.heartbeatIntervalMs || 30000,
      timeoutMs: options.heartbeatTimeoutMs || 60000,
      maxMissed: options.maxMissedHeartbeats || 3,
      onTimeout: () => {
        console.warn('[GatewayClient] Heartbeat timeout, reconnecting...');
        if (this.ws) {
          this.ws.close();
        }
      },
      onHealthy: () => {
        console.log('[GatewayClient] Connection restored');
      },
      onMissed: (count, timeSince) => {
        console.warn(`[GatewayClient] Missed heartbeat ${count} times, timeSince=${timeSince}ms`);
      }
    });
    
    this.reconnectStrategy = new GatewayReconnectStrategy({
      maxRetries: options.maxReconnectRetries || 5,
      baseDelay: options.reconnectBaseDelay || 1000,
      maxDelay: options.reconnectMaxDelay || 30000,
      onStateChange: (state, data) => {
        console.log(`[GatewayClient] Reconnect state: ${state}`, data);
      }
    });
    
    this.onHelloOk = options.onHelloOk || null;
    this.onEvent = options.onEvent || null;
    this.onConnect = options.onConnect || null;
    this.onDisconnect = options.onDisconnect || null;
    this.onError = options.onError || null;
    this.onAgentMessage = options.onAgentMessage || null;
  }

  _loadOrGenerateDeviceKey() {
    if (this.deviceKeyPair && this.deviceKeyPair.privateKey) {
      console.log(`[GatewayClient] Using provided deviceKeyPair for deviceId: ${this.deviceId}`);
      return;
    }
    
    if (this.deviceId) {
      const openclawIdentityPath = path.join(process.env.HOME || '/root', '.openclaw', 'identity', 'device.json');
      try {
        if (fs.existsSync(openclawIdentityPath)) {
          const identityData = JSON.parse(fs.readFileSync(openclawIdentityPath, 'utf8'));
          if (identityData.deviceId === this.deviceId) {
            this.deviceKeyPair = {
              publicKey: identityData.publicKeyPem,
              privateKey: identityData.privateKeyPem
            };
            console.log(`[GatewayClient] Loaded OpenClaw device key: ${this.deviceId}`);
            return;
          }
        }
      } catch (err) {
        console.warn(`[GatewayClient] Failed to load OpenClaw identity: ${err.message}`);
      }
      
      const deviceKeyPath = path.join(this.dataPath, `.device-key-${this.deviceId}.json`);
      try {
        if (fs.existsSync(deviceKeyPath)) {
          const keyData = JSON.parse(fs.readFileSync(deviceKeyPath, 'utf8'));
          if (keyData.deviceId === this.deviceId) {
            this.deviceKeyPair = {
              publicKey: keyData.publicKey,
              privateKey: keyData.privateKey
            };
            console.log(`[GatewayClient] Loaded device key for ${this.deviceId} from ${deviceKeyPath}`);
            return;
          }
        }
      } catch (err) {
        console.warn(`[GatewayClient] Failed to load device key file: ${err.message}`);
      }
      
      console.log(`[GatewayClient] No device key found for deviceId: ${this.deviceId}, generating new key pair...`);
      try {
        this.deviceKeyPair = crypto.generateKeyPairSync('ed25519');
        
        const keyData = {
          deviceId: this.deviceId,
          publicKey: this.deviceKeyPair.publicKey.export({ type: 'spki', format: 'pem' }),
          privateKey: this.deviceKeyPair.privateKey.export({ type: 'pkcs8', format: 'pem' })
        };
        
        fs.writeFileSync(deviceKeyPath, JSON.stringify(keyData, null, 2));
        console.log(`[GatewayClient] Generated new device key for deviceId: ${this.deviceId}`);
      } catch (err) {
        console.warn(`[GatewayClient] Failed to generate device key: ${err.message}`);
      }
      return;
    }
    
    const deviceKeyPath = path.join(this.dataPath, '.device-key.json');
    try {
      if (fs.existsSync(deviceKeyPath)) {
        const keyData = JSON.parse(fs.readFileSync(deviceKeyPath, 'utf8'));
        this.deviceKeyPair = {
          publicKey: keyData.publicKey,
          privateKey: keyData.privateKey
        };
        this.deviceId = keyData.deviceId;
        console.log(`[GatewayClient] Loaded device key: ${this.deviceId}`);
      } else {
        this.deviceKeyPair = crypto.generateKeyPairSync('ed25519');
        this.deviceId = crypto.randomBytes(8).toString('hex');
        
        const keyData = {
          deviceId: this.deviceId,
          publicKey: this.deviceKeyPair.publicKey.export({ type: 'spki', format: 'pem' }),
          privateKey: this.deviceKeyPair.privateKey.export({ type: 'pkcs8', format: 'pem' })
        };
        
        fs.writeFileSync(deviceKeyPath, JSON.stringify(keyData, null, 2));
        console.log(`[GatewayClient] Generated new device key: ${this.deviceId}`);
      }
    } catch (err) {
      console.warn(`[GatewayClient] Failed to load/generate device key: ${err.message}`);
    }
  }

  _signNonce(nonce) {
    if (!this.deviceKeyPair || !this.deviceKeyPair.privateKey) {
      return null;
    }
    try {
      const privateKey = crypto.createPrivateKey({
        key: this.deviceKeyPair.privateKey,
        format: 'pem',
        type: 'pkcs8'
      });
      const signature = crypto.sign(null, Buffer.from(nonce), privateKey);
      return signature.toString('base64');
    } catch (err) {
      console.warn(`[GatewayClient] Failed to sign nonce: ${err.message}`);
      return null;
    }
  }

  _buildDeviceAuthPayload(nonce, signedAtMs) {
    const scopes = this.scopes.join(',');
    const token = this.token || '';
    const clientId = 'cli';
    const clientMode = 'cli';
    const role = this.role || 'operator';
    const platform = process.platform;
    const deviceFamily = 'node';
    
    const payload = [
      'v3',
      this.deviceId,
      clientId,
      clientMode,
      role,
      scopes,
      String(signedAtMs),
      token,
      nonce,
      platform,
      deviceFamily
    ].join('|');
    
    return payload;
  }

  _signPayload(payload) {
    if (!this.deviceKeyPair || !this.deviceKeyPair.privateKey) {
      return null;
    }
    try {
      const privateKey = crypto.createPrivateKey({
        key: this.deviceKeyPair.privateKey,
        format: 'pem',
        type: 'pkcs8'
      });
      const signature = crypto.sign(null, Buffer.from(payload, 'utf8'), privateKey);
      return signature.toString('base64url');
    } catch (err) {
      console.warn(`[GatewayClient] Failed to sign payload: ${err.message}`);
      return null;
    }
  }

  _publicKeyToBase64Url(pemKey) {
    try {
      if (!pemKey.includes('BEGIN')) {
        return pemKey;
      }
      const key = crypto.createPublicKey(pemKey);
      const der = key.export({ type: 'spki', format: 'der' });
      const ed25519Prefix = Buffer.from([0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00]);
      let rawKey = der;
      if (der.length === 44 && der[0] === 0x30) {
        rawKey = der.slice(der.length - 32);
      } else if (der.equals(Buffer.concat([ed25519Prefix, der.slice(ed25519Prefix.length)]))) {
        rawKey = der.slice(ed25519Prefix.length);
      }
      return rawKey.toString('base64url');
    } catch (err) {
      console.warn(`[GatewayClient] Failed to convert public key: ${err.message}`);
      return pemKey;
    }
  }

  start() {
    if (this.closed) return;
    this.connect();
  }

  stop() {
    this.closed = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    this.heartbeat.stop();
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.connected = false;
    this.authenticated = false;
    
    for (const [id, promise] of this.pending) {
      promise.reject(new Error('Gateway client stopped'));
    }
    this.pending.clear();
    
    for (const [id, timer] of this.requestTimers) {
      clearTimeout(timer);
    }
    this.requestTimers.clear();
  }

  connect() {
    if (this.closed) return;
    
    try {
      const url = new URL(this.url);
      const origin = `http://${url.host}`;
      this.ws = new WebSocket(this.url, { 
        rejectUnauthorized: false,
        headers: {
          'Origin': origin
        }
      });
      
      this.ws.on('open', () => {
        console.log(`[GatewayClient] WebSocket connected, waiting for challenge...`);
      });

      this.ws.on('message', (data) => {
        this.handleMessage(data.toString());
      });

      this.ws.on('close', (code, reason) => {
        console.log(`[GatewayClient] WebSocket closed: ${code} - ${reason}`);
        this.heartbeat.stop();
        this.connected = false;
        this.authenticated = false;
        if (this.onDisconnect) this.onDisconnect(code, reason);
        this.scheduleReconnect();
      });

      this.ws.on('error', (error) => {
        console.error(`[GatewayClient] WebSocket error: ${error.message}`);
        if (this.onError) this.onError(error);
      });

      this.ws.on('pong', () => {
        this.heartbeat.onPong();
      });

    } catch (error) {
      console.error(`[GatewayClient] Connection error: ${error.message}`);
      if (this.onError) this.onError(error);
      this.scheduleReconnect();
    }
  }

  scheduleReconnect() {
    if (this.closed) return;
    
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
    }
    
    console.log(`[GatewayClient] Scheduling reconnect in ${this.backoffMs}ms`);
    this.reconnectTimer = setTimeout(() => {
      this.backoffMs = Math.min(this.backoffMs * 2, this.maxBackoffMs);
      this.connect();
    }, this.backoffMs);
  }

  handleMessage(raw) {
    try {
      const msg = JSON.parse(raw);
      console.log('[GatewayClient] Received:', JSON.stringify(sanitizeForLog(msg)).substring(0, 200));
      
      if (msg.event === 'connect.challenge') {
        this.handleConnectChallenge(msg);
        return;
      }

      if (msg.event === 'tick') {
        this.lastTick = Date.now();
        if (this.onEvent) this.onEvent(msg);
        return;
      }

      if (msg.event === 'health') {
        this.lastTick = Date.now();
        if (msg.payload?.heartbeatSeconds) {
          const newInterval = msg.payload.heartbeatSeconds * 1000;
          if (newInterval !== this.tickIntervalMs) {
            this.tickIntervalMs = newInterval;
            this.startTick();
          }
        }
        if (this.onEvent) this.onEvent(msg);
        return;
      }

      if (msg.event) {
        if (this.onEvent) this.onEvent(msg);
        return;
      }

      if (msg.id) {
        const promise = this.pending.get(msg.id);
        if (promise) {
          this._clearRequestTimer(msg.id);
          this.pending.delete(msg.id);
          if (msg.ok) {
            promise.resolve(msg.payload);
          } else if (msg.result) {
            promise.resolve(msg.result);
          } else if (msg.error) {
            promise.reject(new Error(msg.error.message || 'Unknown error'));
          } else {
            promise.reject(new Error('Unknown error'));
          }
        }
      }
    } catch (error) {
      console.error(`[GatewayClient] Parse error: ${error.message}`);
    }
  }

  handleConnectChallenge(msg) {
    if (!msg.payload || !msg.payload.nonce) {
      console.error('[GatewayClient] Missing nonce in challenge');
      this.ws.close(1008, 'Missing nonce');
      return;
    }

    this.nonce = msg.payload.nonce;
    this.sendConnect();
  }

  sendConnect() {
    const params = {
      minProtocol: 3,
      maxProtocol: 3,
      client: {
        id: 'cli',
        displayName: this.clientName,
        version: this.clientVersion,
        platform: process.platform,
        mode: 'cli',
        deviceFamily: 'node',
        instanceId: generateId()
      },
      caps: [],
      auth: undefined,
      role: this.role,
      scopes: this.scopes
    };

    if (this.token || this.password) {
      params.auth = {
        token: this.token || undefined,
        password: this.password || undefined
      };
    }

    if (this.nonce) {
      const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(this.nonce);
      
      if (!isUUID) {
        params.device = {
          nonce: this.nonce
        };
        console.log(`[GatewayClient] Using IronClaw device.nonce auth`);
      } else {
        if (this.deviceId && this.deviceKeyPair) {
          const signedAtMs = Date.now();
          const payload = this._buildDeviceAuthPayload(this.nonce, signedAtMs);
          const signature = this._signPayload(payload);
          const publicKeyBase64Url = this._publicKeyToBase64Url(this.deviceKeyPair.publicKey);
          
          if (signature) {
            params.device = {
              id: this.deviceId,
              nonce: this.nonce,
              publicKey: publicKeyBase64Url,
              signature: signature,
              signedAt: signedAtMs
            };
            console.log(`[GatewayClient] Using OpenClaw device signature auth, deviceId: ${this.deviceId}`);
            console.log(`[GatewayClient] Auth payload: ${payload.substring(0, 100)}...`);
          } else {
            console.log(`[GatewayClient] Using OpenClaw token auth (signature failed)`);
          }
        } else {
          console.log(`[GatewayClient] Using OpenClaw token auth (no device key)`);
        }
      }
    } else {
      console.log(`[GatewayClient] Using token auth`);
    }

    console.log('[GatewayClient] Sending connect with scopes:', this.scopes);
    this.request('connect', params, true)
      .then((helloOk) => {
        console.log('[GatewayClient] HelloOk response:', JSON.stringify(helloOk).substring(0, 500));
        
        const grantedScopes = helloOk?.scopes || helloOk?.policy?.scopes || helloOk?.auth?.scopes || [];
        const allowedMethods = helloOk?.features?.methods || [];
        
        console.log('[GatewayClient] Authentication successful, requested scopes:', this.scopes, ', granted scopes:', grantedScopes);
        console.log('[GatewayClient] Allowed methods:', allowedMethods.slice(0, 10), '...(total:', allowedMethods.length, ')');
        
        const canSendMessage = allowedMethods.includes('send') || allowedMethods.includes('chat.send') || allowedMethods.includes('message');
        if (!canSendMessage) {
          console.warn('[GatewayClient] WARNING: No message sending method available! Methods:', allowedMethods.slice(0, 20));
        } else {
          console.log('[GatewayClient] Message sending is available (send/chat.send/message in methods)');
        }
        
        this.authenticated = true;
        this.connected = true;
        this.backoffMs = 1000;
        
        this.heartbeat.start(this.ws);
        
        if (helloOk.policy?.tickIntervalMs) {
          this.tickIntervalMs = helloOk.policy.tickIntervalMs;
          this.startTick();
        } else {
          console.log('[GatewayClient] Server does not send tick events, skipping tick timeout');
        }
        
        if (this.onHelloOk) this.onHelloOk(helloOk);
        if (this.onConnect) this.onConnect();
      })
      .catch((error) => {
        console.error(`[GatewayClient] Authentication failed: ${error.message}`);
        this.ws.close(1008, 'Authentication failed');
      });
  }

  startTick() {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
    }
    this.lastTick = Date.now();
    this.tickTimer = setInterval(() => {
      if (Date.now() - this.lastTick > this.tickIntervalMs * 2) {
        console.warn('[GatewayClient] No tick received, reconnecting...');
        this.ws.close();
      }
    }, this.tickIntervalMs);
  }

  _clearRequestTimer(id) {
    const timer = this.requestTimers.get(id);
    if (timer) {
      clearTimeout(timer);
      this.requestTimers.delete(id);
    }
  }

  _cleanupOldestPending() {
    const entries = Array.from(this.pending.entries());
    if (entries.length === 0) return;
    
    const [oldestId, oldest] = entries.reduce((a, b) => 
      a[1].createdAt < b[1].createdAt ? a : b
    );
    
    this._clearRequestTimer(oldestId);
    this.pending.delete(oldestId);
    oldest.reject(new Error('Request evicted due to queue overflow'));
    console.warn(`[GatewayClient] Evicted oldest pending request: ${oldestId}`);
  }

  request(method, params = {}, skipAuthCheck = false) {
    return new Promise((resolve, reject) => {
      if (!skipAuthCheck && !this.methodAllowlist.has(method)) {
        reject(new Error(`Method not allowed: ${method}`));
        return;
      }

      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        reject(new Error('Not connected'));
        return;
      }

      if (!skipAuthCheck && !this.authenticated) {
        reject(new Error('Not connected or not authenticated'));
        return;
      }

      if (this.pending.size >= this.maxPendingRequests) {
        this._cleanupOldestPending();
      }

      const id = generateId();
      const promise = { resolve, reject, createdAt: Date.now() };
      this.pending.set(id, promise);

      const frame = {
        type: 'req',
        id,
        method,
        params
      };

      console.log('[GatewayClient] Sending:', JSON.stringify(sanitizeForLog(frame)).substring(0, 200));

      this.ws.send(JSON.stringify(frame));

      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          this.requestTimers.delete(id);
          reject(new Error(`Request timeout after ${this.requestTimeoutMs}ms`));
          console.warn(`[GatewayClient] Request timeout: ${id}`);
        }
      }, this.requestTimeoutMs);
      
      this.requestTimers.set(id, timer);
    });
  }

  sendAgentMessage(agentId, message, session, history = []) {
    return this.request('agent', {
      idempotencyKey: generateId(),
      message,
      agentId: agentId,
      sessionId: session,
      history: history.slice(-10).map(h => ({ role: h.role, content: h.content }))
    });
  }

  getStatus() {
    return {
      url: this.url,
      connected: this.connected,
      authenticated: this.authenticated,
      pendingRequests: this.pending.size,
      heartbeat: this.heartbeat.getStatus()
    };
  }
}

module.exports = GatewayClient;
