/**
 * @fileoverview 本地 Token 认证模块
 * 提供基于 HMAC-SHA256 签名的安全 Token 生成和验证机制
 * 支持作用域（scope）权限控制、Token 过期管理和自动清理
 * 
 * @module LocalTokenAuth
 * @author MGChat Team
 * @version 1.0.0
 * 
 * @example
 * const { LocalTokenAuth } = require('./local-token-auth');
 * 
 * // 创建认证实例
 * const auth = new LocalTokenAuth({
 *   tokenTTL: 86400000,  // 24小时过期
 *   maxTokensPerUser: 10  // 每用户最多10个token
 * });
 * 
 * // 生成token
 * const tokenResult = auth.generateToken('user123', ['read', 'write']);
 * console.log(tokenResult.token);  // 完整token字符串
 * 
 * // 验证token
 * const verification = auth.verifyToken(tokenResult.token);
 * if (verification.valid) {
 *   console.log('用户ID:', verification.userId);
 *   console.log('权限:', verification.scopes);
 * }
 */

const crypto = require('crypto');

/**
 * 本地 Token 认证类
 * 提供完整的 Token 生命周期管理，包括生成、验证、撤销和清理
 * 
 * @class LocalTokenAuth
 * @example
 * const auth = new LocalTokenAuth({
 *   secret: 'your-secret-key',        // 可选，不提供则自动生成
 *   tokenTTL: 3600000,                 // Token有效期（毫秒），默认24小时
 *   maxTokensPerUser: 5,               // 每用户最大Token数，默认10
 *   onTokenExpired: (tokenId, payload) => {  // Token过期回调
 *     console.log(`Token ${tokenId} 已过期`);
 *   }
 * });
 */
class LocalTokenAuth {
  /**
   * 创建 LocalTokenAuth 实例
   * 
   * @constructor
   * @param {Object} [options={}] - 配置选项
   * @param {string} [options.secret] - HMAC签名密钥，不提供则自动生成32字节随机密钥
   * @param {number} [options.tokenTTL=86400000] - Token过期时间（毫秒），默认24小时
   * @param {number} [options.maxTokensPerUser=10] - 每个用户允许的最大并发Token数量
   * @param {Function} [options.onTokenExpired] - Token过期时的回调函数
   * @param {Function} [options.onTokenExpired.tokenId] - 过期的Token ID
   * @param {Function} [options.onTokenExpired.payload] - Token的payload数据
   */
  constructor(options = {}) {
    /**
     * 存储所有活跃的Token (Map<tokenId, payload>)
     * @type {Map<string, Object>}
     * @private
     */
    this.tokens = new Map();
    
    /**
     * HMAC签名密钥
     * @type {string}
     * @private
     */
    this.secret = options.secret || crypto.randomBytes(32).toString('hex');
    
    /**
     * Token有效期（毫秒）
     * @type {number}
     */
    this.tokenTTL = options.tokenTTL || 86400000;
    
    /**
     * 每用户最大Token数量
     * @type {number}
     */
    this.maxTokensPerUser = options.maxTokensPerUser || 10;
    
    /**
     * Token过期回调函数
     * @type {Function}
     * @private
     */
    this.onTokenExpired = options.onTokenExpired || (() => {});
  }

  /**
   * 为指定用户生成新的认证Token
   * 
   * @param {string} userId - 用户唯一标识符
   * @param {string[]} [scopes=[]] - Token的作用域/权限列表
   * @returns {Object} Token信息对象
   * @returns {string} returns.token - 完整的Token字符串（格式：tokenId.signature）
   * @returns {string} returns.tokenId - Token的唯一标识符
   * @returns {number} returns.expiresAt - Token的过期时间戳（毫秒）
   * @returns {string[]} returns.scopes - Token的作用域列表
   * 
   * @example
   * const result = auth.generateToken('user123', ['read', 'write', 'admin']);
   * // 返回:
   * // {
   * //   token: "a1b2c3d4e5f6...signature",
   * //   tokenId: "a1b2c3d4e5f6...",
   * //   expiresAt: 1703980800000,
   * //   scopes: ['read', 'write', 'admin']
   * // }
   * 
   * @throws {Error} 当userId为空时可能抛出错误
   */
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

  /**
   * 使用HMAC-SHA256对Token进行签名
   * 
   * @private
   * @param {string} tokenId - Token的唯一标识符
   * @param {Object} payload - Token的负载数据
   * @returns {string} 32字符的十六进制签名
   */
  _sign(tokenId, payload) {
    const data = `${tokenId}:${payload.userId}:${payload.expiresAt}:${payload.scopes.join(',')}`;
    return crypto
      .createHmac('sha256', this.secret)
      .update(data)
      .digest('hex')
      .substring(0, 32);
  }

  /**
   * 验证Token的有效性并返回解码后的信息
   * 
   * @param {string} token - 要验证的完整Token字符串
   * @returns {Object} 验证结果
   * @returns {boolean} returns.valid - Token是否有效
   * @returns {string} [returns.userId] - 用户ID（仅当valid=true时）
   * @returns {string[]} [returns.scopes] - 权限列表（仅当valid=true时）
   * @returns {string} [returns.tokenId] - Token标识符（仅当valid=true时）
   * @returns {number} [returns.expiresAt] - 过期时间（仅当valid=true时）
   * @returns {string} [returns.error] - 错误信息（仅当valid=false时）
   * 
   * @example
   * const result = auth.verifyToken(userToken);
   * if (result.valid) {
   *   console.log(`欢迎, 用户 ${result.userId}`);
   *   console.log(`权限: ${result.scopes.join(', ')}`);
   * } else {
   *   console.error(`验证失败: ${result.error}`);
   * }
   */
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

  /**
   * 检查Token是否具有指定的作用域/权限
   * 
   * @param {string} token - 完整的Token字符串
   * @param {string} scope - 要检查的作用域名称
   * @returns {boolean} 如果Token有效且拥有该权限（或通配符*），则返回true
   * 
   * @example
   * if (auth.hasScope(userToken, 'write')) {
   *   // 允许写入操作
   * }
   * 
   * // 通配符匹配所有权限
   * if (auth.hasScope(adminToken, 'anything')) {
   *   // admin有*权限，总是返回true
   * }
   */
  hasScope(token, scope) {
    const result = this.verifyToken(token);
    if (!result.valid) return false;
    return result.scopes.includes(scope) || result.scopes.includes('*');
  }

  /**
   * 撤销指定的Token使其立即失效
   * 
   * @param {string} token - 要撤销的完整Token字符串
   * @returns {boolean} 如果Token存在并被成功撤销则返回true，否则返回false
   * 
   * @example
   * const success = auth.revokeToken(oldToken);
   * if (success) {
   *   console.log('Token已撤销');
   * }
   */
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

  /**
   * 根据Token ID撤销Token
   * 
   * @param {string} tokenId - Token的唯一标识符
   * @returns {boolean} 如果Token存在并被成功撤销则返回true
   */
  revokeTokenById(tokenId) {
    const payload = this.tokens.get(tokenId);
    if (payload) {
      this.tokens.delete(tokenId);
      console.log(`[TokenAuth] Revoked token ${tokenId} for user ${payload.userId}`);
      return true;
    }
    return false;
  }

  /**
   * 撤销指定用户的所有Token
   * 
   * @param {string} userId - 用户唯一标识符
   * @returns {number} 被撤销的Token数量
   * 
   * @example
   * // 用户登出时撤销其所有token
   * const count = auth.revokeAllUserTokens('user123');
   * console.log(`已撤销 ${count} 个Token`);
   */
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

  /**
   * 清理用户的旧Token以保持不超过最大限制
   * 
   * @private
   * @param {string} userId - 用户ID
   */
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

  /**
   * 清理所有过期的Token
   * 应该定期调用此方法以释放内存
   * 
   * @returns {number} 被清理的过期Token数量
   * 
   * @example
   * // 每5分钟执行一次清理
   * setInterval(() => {
   *   const cleaned = auth.cleanup();
   *   if (cleaned > 0) {
   *     console.log(`已清理 ${cleaned} 个过期Token`);
   *   }
   * }, 300000);
   */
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

  /**
   * 获取Token统计信息
   * 
   * @returns {Object} 统计数据
   * @returns {number} returns.total - 当前活跃Token总数
   * @returns {Object} returns.byUser - 按用户分组的Token数量映射
   * @returns {number} returns.expiringSoon - 1小时内过期的Token数量
   */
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

  /**
   * 获取指定用户的所有活跃Token信息
   * 
   * @param {string} userId - 用户唯一标识符
   * @returns {Object[]} 该用户的Token列表
   * @returns {string} returns[].tokenId - Token标识符
   * @returns {number} returns[].createdAt - 创建时间戳
   * @returns {number} returns[].expiresAt - 过期时间戳
   * @returns {string[]} returns[].scopes - 权限列表
   */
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
