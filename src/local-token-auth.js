/**
 * LocalTokenAuth - 本地 Token 认证
 * 借鉴 Control Center local-token-auth.ts
 */

const crypto = require('crypto');

class LocalTokenAuth {
  constructor(options = {}) {
    this.tokens = new Map();
    this.secret = options.secret || crypto.randomBytes(32).toString('hex');
    this.tokenTTL = options.tokenTTL || 86400000;
    this.maxTokensPerUser = options.maxTokensPerUser || 10;
    this.onTokenExpired = options.onTokenExpired || (() => {});
  }

  generateToken(userId, scopes = []) {
    const tokenId = crypto.randomBytes(16).toString('hex');
    const payload = {
      userId,
      scopes,
      createdAt: Date.now(),
      expiresAt: Date.now() + this.tokenTTL
    };
    
    const signature = this._sign(tokenId, payload);
    
    this._cleanupUserTokens(userId);
    
    this.tokens.set(tokenId, payload);
    
    console.log(`[TokenAuth] Generated token for user ${userId}, expires in ${this.tokenTTL}ms`);
    
    return {
      token: `${tokenId}.${signature}`,
      tokenId,
      expiresAt: payload.expiresAt,
      scopes
    };
  }

  _sign(tokenId, payload) {
    const data = `${tokenId}:${payload.userId}:${payload.expiresAt}:${payload.scopes.join(',')}`;
    return crypto
      .createHmac('sha256', this.secret)
      .update(data)
      .digest('hex')
      .substring(0, 32);
  }

  verifyToken(token) {
    if (!token || typeof token !== 'string') {
      return { valid: false, error: 'Invalid token format' };
    }
    
    const parts = token.split('.');
    if (parts.length !== 2) {
      return { valid: false, error: 'Invalid token format' };
    }
    
    const [tokenId, signature] = parts;
    const payload = this.tokens.get(tokenId);
    
    if (!payload) {
      return { valid: false, error: 'Token not found' };
    }
    
    if (Date.now() > payload.expiresAt) {
      this.tokens.delete(tokenId);
      this.onTokenExpired(tokenId, payload);
      return { valid: false, error: 'Token expired' };
    }
    
    const expectedSignature = this._sign(tokenId, payload);
    if (signature !== expectedSignature) {
      return { valid: false, error: 'Invalid signature' };
    }
    
    return {
      valid: true,
      userId: payload.userId,
      scopes: payload.scopes,
      tokenId,
      expiresAt: payload.expiresAt
    };
  }

  hasScope(token, scope) {
    const result = this.verifyToken(token);
    if (!result.valid) return false;
    return result.scopes.includes(scope) || result.scopes.includes('*');
  }

  revokeToken(token) {
    const parts = token.split('.');
    if (parts.length >= 1) {
      const tokenId = parts[0];
      const payload = this.tokens.get(tokenId);
      if (payload) {
        this.tokens.delete(tokenId);
        console.log(`[TokenAuth] Revoked token ${tokenId} for user ${payload.userId}`);
        return true;
      }
    }
    return false;
  }

  revokeTokenById(tokenId) {
    const payload = this.tokens.get(tokenId);
    if (payload) {
      this.tokens.delete(tokenId);
      console.log(`[TokenAuth] Revoked token ${tokenId} for user ${payload.userId}`);
      return true;
    }
    return false;
  }

  revokeAllUserTokens(userId) {
    let count = 0;
    for (const [tokenId, payload] of this.tokens) {
      if (payload.userId === userId) {
        this.tokens.delete(tokenId);
        count++;
      }
    }
    console.log(`[TokenAuth] Revoked ${count} tokens for user ${userId}`);
    return count;
  }

  _cleanupUserTokens(userId) {
    const userTokens = [];
    for (const [tokenId, payload] of this.tokens) {
      if (payload.userId === userId) {
        userTokens.push({ tokenId, createdAt: payload.createdAt });
      }
    }
    
    if (userTokens.length >= this.maxTokensPerUser) {
      userTokens.sort((a, b) => a.createdAt - b.createdAt);
      const toRemove = userTokens.slice(0, userTokens.length - this.maxTokensPerUser + 1);
      for (const { tokenId } of toRemove) {
        this.tokens.delete(tokenId);
        console.log(`[TokenAuth] Cleaned up old token ${tokenId}`);
      }
    }
  }

  cleanup() {
    const now = Date.now();
    let cleaned = 0;
    for (const [tokenId, payload] of this.tokens) {
      if (now > payload.expiresAt) {
        this.tokens.delete(tokenId);
        this.onTokenExpired(tokenId, payload);
        cleaned++;
      }
    }
    if (cleaned > 0) {
      console.log(`[TokenAuth] Cleaned up ${cleaned} expired tokens`);
    }
    return cleaned;
  }

  getStats() {
    const stats = {
      total: this.tokens.size,
      byUser: {},
      expiringSoon: 0
    };
    
    const oneHour = Date.now() + 3600000;
    
    for (const payload of this.tokens.values()) {
      stats.byUser[payload.userId] = (stats.byUser[payload.userId] || 0) + 1;
      if (payload.expiresAt < oneHour) {
        stats.expiringSoon++;
      }
    }
    
    return stats;
  }

  getUserTokens(userId) {
    const tokens = [];
    for (const [tokenId, payload] of this.tokens) {
      if (payload.userId === userId) {
        tokens.push({
          tokenId,
          createdAt: payload.createdAt,
          expiresAt: payload.expiresAt,
          scopes: payload.scopes
        });
      }
    }
    return tokens;
  }
}

module.exports = { LocalTokenAuth };
