const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const userDataService = require('./user-data-service');

const DB_PATH = path.join(process.env.DATA_PATH || './data', 'mgchat-multiuser.db');

class AdminService {
    
    constructor() {
        this.userDataService = userDataService;
    }
    
    /**
     * 获取所有用户的完整列表 (含统计信息)
     */
    getAllUsersDetailed(options = {}) {
        const database = this._getDB();
        const page = options.page || 1;
        const limit = options.limit || 20;
        const offset = (page - 1) * limit;
        
        const users = database.prepare(`
            SELECT 
                u.*,
                (SELECT COUNT(*) FROM chats WHERE user_id = u.id) as chat_count,
                (SELECT COUNT(DISTINCT m.chat_id) FROM messages m 
                 JOIN chats c ON c.id = m.chat_id 
                 WHERE c.user_id = u.id) as message_count
            FROM users u
            WHERE u.status != 'deleted'
            ORDER BY u.created_at DESC
            LIMIT ? OFFSET ?
        `).all(limit, offset);
        
        const total = database.prepare(
            "SELECT COUNT(*) as count FROM users WHERE status != 'deleted'"
        ).get().count;
        
        // 补充磁盘使用信息
        const usersWithStats = users.map(user => ({
            ...user,
            diskUsage: this.userDataService.getUserDiskUsage(user.id),
            skillsCount: this.userDataService.listUserSkills(user.id).length,
            memoriesCount: this.userDataService.listUserMemories(user.id).length
        }));
        
        return {
            users: usersWithStats,
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit)
        };
    }
    
    /**
     * 获取指定用户的详细数据 (Admin专用,可跨用户访问)
     */
    getUserFullData(targetUserId) {
        const database = this._getDB();
        
        // 获取用户基本信息
        const user = database.prepare(
            'SELECT * FROM users WHERE id = ? AND status != ?'
        ).get(targetUserId, 'deleted');
        
        if (!user) {
            throw new Error('用户不存在');
        }
        
        // 获取用户的会话列表
        const chats = database.prepare(
            'SELECT * FROM chats WHERE user_id = ? ORDER BY updated_at DESC LIMIT 50'
        ).all(targetUserId);
        
        // 获取用户配置
        const userConfig = this.userDataService.getUserConfig(targetUserId);
        
        // 获取用户Skills列表
        const skills = this.userDataService.listUserSkills(targetUserId);
        
        // 获取用户记忆列表
        const memories = this.userDataService.listUserMemories(targetUserId);
        
        // 获取磁盘使用情况
        const diskUsage = this.userDataService.getUserDiskUsage(targetUserId);
        
        return {
            user: {
                id: user.id,
                username: user.username,
                email: user.email,
                displayName: user.display_name,
                role: user.role,
                status: user.status,
                createdAt: user.created_at,
                lastLoginAt: user.last_login_at,
                lastActivityAt: user.last_activity_at
            },
            stats: {
                chatCount: chats.length,
                skillsCount: skills.length,
                memoriesCount: memories.length,
                diskUsage
            },
            config: userConfig,
            recentChats: chats.slice(0, 10),
            skills,
            memories
        };
    }
    
    /**
     * 配置用户的Agent参数 (Admin特权)
     * 这是核心功能! Admin可以为每个用户定制不同的Agent行为
     */
    configureUserAgent(targetUserId, agentConfig) {
        // 验证目标用户存在
        const database = this._getDB();
        const user = database.prepare(
            'SELECT id FROM users WHERE id = ? AND status != ?'
        ).get(targetUserId, 'deleted');
        
        if (!user) {
            throw new Error('目标用户不存在');
        }
        
        // 验证agentConfig的有效性
        const validKeys = [
            'defaultModel', 'temperature', 'maxTokens',
            'systemPrompt', 'toolsEnabled', 'memoryEnabled',
            'skillsEnabled', 'allowedAgents', 'rateLimit'
        ];
        
        const sanitizedConfig = {};
        for (const key of Object.keys(agentConfig)) {
            if (validKeys.includes(key)) {
                sanitizedConfig[key] = agentConfig[key];
            } else {
                console.warn(`[Admin] 无效的Agent配置项: ${key}, 已忽略`);
            }
        }
        
        // 更新用户的agent_config字段 (数据库)
        database.prepare(
            'UPDATE users SET agent_config = ?, updated_at = ? WHERE id = ?'
        ).run(
            JSON.stringify(sanitizedConfig),
            Math.floor(Date.now() / 1000),
            targetUserId
        );
        
        // 同步更新用户的config.json文件
        const currentConfig = this.userDataService.getUserConfig(targetUserId);
        const updatedConfig = {
            ...currentConfig,
            agent: {
                ...currentConfig.agent,
                ...sanitizedConfig
            }
        };
        
        this.userDataService.updateUserConfig(targetUserId, updatedConfig);
        
        console.log(`[Admin] 已为用户 ${targetUserId} 配置Agent:`, sanitizedConfig);
        
        return {
            success: true,
            message: 'Agent配置已更新',
            config: sanitizedConfig
        };
    }
    
    /**
     * 更新用户状态 (启用/禁用/删除)
     */
    updateUserStatus(targetUserId, newStatus, adminUserId) {
        const database = this._getDB();
        
        const validStatuses = ['active', 'suspended'];
        if (!validStatuses.includes(newStatus)) {
            throw new Error(`无效的状态值: ${newStatus}`);
        }
        
        // 不能操作自己
        if (targetUserId === adminUserId) {
            throw new Error('不能修改自己的状态');
        }
        
        // 检查目标用户
        const targetUser = database.prepare(
            'SELECT id, role FROM users WHERE id = ?'
        ).get(targetUserId);
        
        if (!targetUser) {
            throw new Error('用户不存在');
        }
        
        // 不能禁用最后一个管理员
        if (newStatus === 'suspended' && targetUser.role === 'admin') {
            const activeAdminCount = database.prepare(
                "SELECT COUNT(*) as count FROM users WHERE role = 'admin' AND status = 'active'"
            ).get().count;
            
            if (activeAdminCount <= 1) {
                throw new Error('不能禁用最后一个管理员账号');
            }
        }
        
        // 更新状态
        database.prepare(
            "UPDATE users SET status = ?, updated_at = ? WHERE id = ?"
        ).run(newStatus, Math.floor(Date.now() / 1000), targetUserId);
        
        console.log(`[Admin] 用户 ${targetUserId} 状态变更为: ${newStatus}`);
        
        return {
            success: true,
            message: `用户状态已更新为: ${newStatus}`
        };
    }
    
    /**
     * 查看用户的某个具体记忆内容
     */
    viewUserMemory(targetUserId, memoryName) {
        try {
            const content = this.userDataService.readUserMemory(targetUserId, memoryName);
            return {
                success: true,
                memoryName,
                content,
                userId: targetUserId
            };
        } catch (error) {
            throw new Error(`无法读取用户记忆: ${error.message}`);
        }
    }
    
    /**
     * 查看用户的对话历史 (分页)
     */
    viewUserChats(targetUserId, options = {}) {
        const database = this._getDB();
        const page = options.page || 1;
        const limit = options.limit || 20;
        const offset = (page - 1) * limit;
        
        const chats = database.prepare(`
            SELECT c.*, COUNT(m.id) as message_count
            FROM chats c
            LEFT JOIN messages m ON m.chat_id = c.id
            WHERE c.user_id = ?
            GROUP BY c.id
            ORDER BY c.updated_at DESC
            LIMIT ? OFFSET ?
        `).all(targetUserId, limit, offset);
        
        const total = database.prepare(
            'SELECT COUNT(*) as count FROM chats WHERE user_id = ?'
        ).get(targetUserId).count;
        
        return {
            chats,
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit)
        };
    }
    
    /**
     * 查看用户的具体会话消息
     */
    viewUserChatMessages(targetUserId, chatId) {
        const database = this._getDB();
        
        // 验证会话归属
        const chat = database.prepare(
            'SELECT * FROM chats WHERE id = ? AND user_id = ?'
        ).get(chatId, targetUserId);
        
        if (!chat) {
            throw new Error('会话不存在或不属于该用户');
        }
        
        const messages = database.prepare(
            'SELECT * FROM messages WHERE chat_id = ? ORDER BY created_at ASC'
        ).all(chatId);
        
        return {
            chat,
            messages
        };
    }
    
    /**
     * @private
     */
    _getDB() {
        const db = new Database(DB_PATH);
        db.pragma('journal_mode = WAL');
        return db;
    }
}

module.exports = new AdminService();
