const authService = require('../services/auth-service');
const DatabasePool = require('../services/database-pool');
const path = require('path');

// 数据库连接池 (生产级优化)
const DB_PATH = path.join(process.env.DATA_PATH || './data', 'mgchat-multiuser.db');
let _dbPool = null;

function getDBPool() {
    if (!_dbPool) {
        _dbPool = new DatabasePool(DB_PATH);
    }
    return _dbPool;
}

/**
 * 认证中间件 - 验证JWT Token
 * 用于保护需要登录的路由
 */
function authMiddleware(req, res, next) {
    try {
        const authHeader = req.headers.authorization;
        
        if (!authHeader) {
            return res.status(401).json({
                error: '未提供认证信息',
                code: 'NO_TOKEN'
            });
        }
        
        const parts = authHeader.split(' ');
        if (parts[0].toLowerCase() !== 'bearer' || !parts[1]) {
            return res.status(401).json({
                error: '无效的认证格式',
                code: 'INVALID_FORMAT'
            });
        }
        
        // 验证Token
        const user = authService.verifyToken(parts[1]);
        
        // 将用户信息挂载到req对象
        req.user = user;
        
        // 更新最后活跃时间 (异步,不阻塞请求)
        _updateLastActivity(user.id);
        
        next();
        
    } catch (error) {
        let statusCode = 401;
        let errorCode = 'INVALID_TOKEN';
        
        if (error.message.includes('过期')) {
            errorCode = 'TOKEN_EXPIRED';
        } else if (error.message.includes('撤销')) {
            errorCode = 'TOKEN_REVOKED';
        } else if (error.message.includes('禁用')) {
            statusCode = 403;
            errorCode = 'ACCOUNT_SUSPENDED';
        }
        
        res.status(statusCode).json({
            error: error.message,
            code: errorCode
        });
    }
}

/**
 * 管理员权限中间件 - 必须在authMiddleware之后使用
 */
function adminMiddleware(req, res, next) {
    try {
        // 防御性检查: 确保用户已认证
        if (!req.user) {
            return res.status(401).json({
                error: '需要先进行身份认证',
                code: 'AUTH_REQUIRED'
            });
        }
        
        authService.requireAdmin(req.user);
        next();
    } catch (error) {
        res.status(403).json({
            error: error.message,
            code: 'FORBIDDEN'
        });
    }
}

/**
 * 可选认证中间件 - 如果有Token则验证,没有也放行
 * 用于某些可选登录的接口
 */
function optionalAuthMiddleware(req, res, next) {
    const authHeader = req.headers.authorization;
    
    if (authHeader && authHeader.startsWith('Bearer ')) {
        try {
            const user = authService.verifyToken(authHeader.split(' ')[1]);
            req.user = user;
        } catch (error) {
            // Token无效,但不阻止访问
            console.warn('[Optional Auth] Token无效:', error.message);
        }
    }
    
    next();
}

/**
 * 异步更新用户最后活跃时间 (使用连接池)
 * @private
 */
function _updateLastActivity(userId) {
    try {
        const pool = getDBPool();
        pool.query(
            'UPDATE users SET last_activity_at = ? WHERE id = ?',
            [Math.floor(Date.now() / 1000), userId]
        );
    } catch (error) {
        // 静默失败,不影响主流程
    }
}

module.exports = {
    authMiddleware,
    adminMiddleware,
    optionalAuthMiddleware
};
