const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

// 配置常量
const JWT_SECRET = process.env.JWT_SECRET || 'mgchat-jwt-secret-change-me-in-production';
const JWT_EXPIRES_IN = '24h';
const REFRESH_EXPIRES_IN = '7d';
const SALT_ROUNDS = 10;

// 独立的多用户数据库路径
const DB_PATH = path.join(process.env.DATA_PATH || './data', 'mgchat-multiuser.db');
let db;

function getDB() {
    if (!db) {
        db = new Database(DB_PATH);
        db.pragma('journal_mode = WAL');
        db.pragma('foreign_keys = ON');
        
        // 初始化表结构
        const schemaPath = path.join(__dirname, '../database/schema.sql');
        if (fs.existsSync(schemaPath)) {
            const schema = fs.readFileSync(schemaPath, 'utf8');
            db.exec(schema);
        }
        
        console.log(`[Auth] 数据库已初始化: ${DB_PATH}`);
    }
    return db;
}

class AuthService {
    
    /**
     * 用户注册
     */
    register({ username, email, password, displayName }) {
        const database = getDB();
        
        // 检查重复
        const existing = database.prepare(
            'SELECT id FROM users WHERE username = ? OR email = ?'
        ).get(username, email);
        
        if (existing) {
            throw new Error('用户名或邮箱已存在');
        }
        
        // 哈希密码
        const passwordHash = bcrypt.hashSync(password, SALT_ROUNDS);
        
        // 创建用户
        const userId = uuidv4();
        const now = Math.floor(Date.now() / 1000);
        
        database.prepare(`
            INSERT INTO users 
            (id, username, email, password_hash, display_name, role, status, created_at, updated_at) 
            VALUES (?, ?, ?, ?, ?, 'user', 'active', ?, ?)
        `).run(userId, username, email, passwordHash, displayName || username, now, now);
        
        // 创建用户数据目录
        this._createUserDirectories(userId);
        
        // 生成Token
        const tokens = this.generateTokens(userId, 'user');
        
        return {
            userId,
            username,
            displayName: displayName || username,
            role: 'user',
            ...tokens
        };
    }
    
    /**
     * 用户登录
     */
    login({ loginId, password }) {
        const database = getDB();
        
        // 查找用户 (支持用户名或邮箱登录)
        const user = database.prepare(
            'SELECT * FROM users WHERE (username = ? OR email = ?) AND status = ?'
        ).get(loginId, loginId, 'active');
        
        if (!user) {
            throw new Error('用户名或密码错误');
        }
        
        // 验证密码
        const isValid = bcrypt.compareSync(password, user.password_hash);
        if (!isValid) {
            throw new Error('密码错误');
        }
        
        // 更新最后登录时间
        const now = Math.floor(Date.now() / 1000);
        database.prepare(
            'UPDATE users SET last_login_at = ?, last_activity_at = ? WHERE id = ?'
        ).run(now, now, user.id);
        
        // 生成Token
        const tokens = this.generateTokens(user.id, user.role);
        
        return {
            userId: user.id,
            username: user.username,
            displayName: user.display_name,
            role: user.role,
            ...tokens
        };
    }
    
    /**
     * 生成JWT Token对
     */
    generateTokens(userId, role) {
        const jti = uuidv4();
        
        const accessToken = jwt.sign(
            { sub: userId, role, type: 'access' },
            JWT_SECRET,
            { 
                expiresIn: JWT_EXPIRES_IN,
                jwtid: jti,
                issuer: 'mgchat-server-lite'
            }
        );
        
        const refreshToken = jwt.sign(
            { sub: userId, role, type: 'refresh' },
            JWT_SECRET,
            { 
                expiresIn: REFRESH_EXPIRES_IN,
                jwtid: uuidv4(),
                issuer: 'mgchat-server-lite'
            }
        );
        
        return {
            accessToken,
            refreshToken,
            tokenType: 'bearer',
            expiresIn: 24 * 60 * 60  // 秒
        };
    }
    
    /**
     * 验证Token并返回用户信息
     */
    verifyToken(token) {
        try {
            const decoded = jwt.verify(token, JWT_SECRET, {
                algorithms: ['HS256'],
                issuer: 'mgchat-server-lite'
            });
            
            // 检查黑名单
            const database = getDB();
            const blacklisted = database.prepare(
                'SELECT jti FROM token_blacklist WHERE jti = ? AND revoked_at > ?'
            ).get(decoded.jti, Math.floor(Date.now() / 1000));
            
            if (blacklisted) {
                throw new Error('Token 已被撤销');
            }
            
            // 获取用户信息
            const user = database.prepare(
                'SELECT id, username, email, display_name, role, status, avatar_url, settings, agent_config FROM users WHERE id = ?'
            ).get(decoded.sub);
            
            if (!user) {
                throw new Error('用户不存在');
            }
            
            if (user.status !== 'active') {
                throw new Error('账号已被禁用');
            }
            
            return user;
            
        } catch (error) {
            if (error.name === 'TokenExpiredError') {
                throw new Error('Token 已过期');
            }
            if (error.message.includes('已被撤销') || error.message === '用户不存在') {
                throw error;
            }
            throw new Error('无效的 Token');
        }
    }
    
    /**
     * 用户登出 (将Token加入黑名单)
     */
    logout(token) {
        try {
            // 先验证token格式 (不验证过期,允许过期token也能被加入黑名单)
            const decoded = jwt.verify(token, JWT_SECRET, {
                algorithms: ['HS256'],
                issuer: 'mgchat-server-lite',
                ignoreExpiration: true  // 允许过期token也能被撤销
            });
            
            if (decoded && decoded.jti) {
                const database = getDB();
                const now = Math.floor(Date.now() / 1000);
                
                // 检查是否已经在黑名单中
                const existing = database.prepare(
                    'SELECT jti FROM token_blacklist WHERE jti = ?'
                ).get(decoded.jti);
                
                if (!existing) {
                    database.prepare(`
                        INSERT INTO token_blacklist 
                        (jti, user_id, token_type, expires_at, revoked_at, reason) 
                        VALUES (?, ?, ?, ?, ?, 'logout')
                    `).run(
                        decoded.jti,
                        decoded.sub,
                        decoded.type || 'access',
                        decoded.exp || (now + 86400),  // 默认24小时后过期
                        now
                    );
                    
                    console.log(`[Auth] 用户 ${decoded.sub} 已登出`);
                }
            }
        } catch (error) {
            console.error('[Auth Logout Error]', error.message);
        }
    }
    
    /**
     * 刷新Token
     */
    refreshToken(refreshTokenStr) {
        try {
            const decoded = jwt.verify(refreshTokenStr, JWT_SECRET, {
                algorithms: ['HS256']
            });
            
            if (decoded.type !== 'refresh') {
                throw new Error('必须是 Refresh Token');
            }
            
            return this.generateTokens(decoded.sub, decoded.role);
            
        } catch (error) {
            throw new Error('Refresh Token 无效或已过期');
        }
    }
    
    /**
     * 检查是否为管理员 (用于中间件)
     */
    requireAdmin(user) {
        if (user.role !== 'admin') {
            const error = new Error('需要管理员权限');
            error.code = 'FORBIDDEN';
            throw error;
        }
        return true;
    }
    
    /**
     * 获取用户列表 (仅Admin)
     */
    listUsers(page = 1, limit = 20) {
        const database = getDB();
        const safePage = Math.max(1, parseInt(page) || 1);
        const safeLimit = Math.min(100, Math.max(1, parseInt(limit) || 20));
        const offset = (safePage - 1) * safeLimit;
        
        const users = database.prepare(`
            SELECT id, username, email, display_name, role, status, 
                   created_at, last_login_at, last_activity_at
            FROM users 
            ORDER BY created_at DESC 
            LIMIT ? OFFSET ?
        `).all(safeLimit, offset);
        
        const total = database.prepare(
            'SELECT COUNT(*) as count FROM users'
        ).get().count;
        
        return { users, total, page, limit };
    }
    
    /**
     * 删除用户 (仅Admin)
     */
    deleteUser(userId, adminUserId) {
        const database = getDB();
        
        // 不能删除自己
        if (userId === adminUserId) {
            throw new Error('不能删除自己的账号');
        }
        
        // 检查目标用户是否存在
        const targetUser = database.prepare(
            'SELECT role FROM users WHERE id = ?'
        ).get(userId);
        
        if (!targetUser) {
            throw new Error('用户不存在');
        }
        
        // 不能删除最后一个管理员
        if (targetUser.role === 'admin') {
            const adminCount = database.prepare(
                "SELECT COUNT(*) as count FROM users WHERE role = 'admin' AND status = 'active'"
            ).get().count;
            
            if (adminCount <= 1) {
                throw new Error('不能删除最后一个管理员账号');
            }
        }
        
        // 软删除 (标记为deleted)
        database.prepare(
            "UPDATE users SET status = 'deleted', updated_at = ? WHERE id = ?"
        ).run(Math.floor(Date.now() / 1000), userId);
        
        return { success: true, message: '用户已删除' };
    }
    
    /**
     * 创建用户数据目录结构
     * @private
     */
    _createUserDirectories(userId) {
        const basePath = process.env.DATA_PATH || './data';
        const userDir = path.join(basePath, 'users', userId);
        
        // 创建用户专属目录
        const dirs = [
            userDir,
            path.join(userDir, 'hermes', 'memory'),
            path.join(userDir, 'hermes', 'skills'),
            path.join(userDir, 'chats'),
            path.join(userDir, 'uploads'),
            path.join(userDir, 'config')
        ];
        
        dirs.forEach(dir => {
            if (!fs.existsSync(dir)) {
                fs.mkdirSync(dir, { recursive: true });
                console.log(`[Auth] 创建用户目录: ${dir}`);
            }
        });
        
        // 创建默认配置文件
        const defaultConfig = {
            hermes: {
                memoryPath: path.join(userDir, 'hermes', 'memory'),
                skillsPath: path.join(userDir, 'hermes', 'skills')
            },
            agent: {
                defaultModel: 'qwen3.6-27b',
                temperature: 0.7,
                maxTokens: 4096
            },
            preferences: {
                language: 'zh-CN',
                theme: 'dark'
            }
        };
        
        fs.writeFileSync(
            path.join(userDir, 'config', 'config.json'),
            JSON.stringify(defaultConfig, null, 2),
            'utf8'
        );
        
        console.log(`[Auth] 用户 ${userId} 的数据目录已初始化`);
    }
}

module.exports = new AuthService();
