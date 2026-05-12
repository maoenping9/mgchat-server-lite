const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const Database = require('better-sqlite3');
const path = require('path');

const { authMiddleware } = require('../middleware/auth-middleware');
const userDataService = require('../services/user-data-service');

router.use(authMiddleware); // 所有session路由都需要认证

// 数据库连接
const DB_PATH = path.join(process.env.DATA_PATH || './data', 'mgchat-multiuser.db');
let db;

function getDB() {
    if (!db) {
        db = new Database(DB_PATH);
        db.pragma('journal_mode = WAL');
    }
    return db;
}

/**
 * GET /api/sessions
 * 获取当前用户的会话列表
 */
router.get('/', (req, res) => {
    try {
        const database = getDB();
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 20;
        const offset = (page - 1) * limit;
        
        // 查询当前用户的会话 (数据隔离!)
        const chats = database.prepare(`
            SELECT c.*, COUNT(m.id) as message_count
            FROM chats c
            LEFT JOIN messages m ON m.chat_id = c.id
            WHERE c.user_id = ?
            GROUP BY c.id
            ORDER BY c.is_pinned DESC, c.updated_at DESC
            LIMIT ? OFFSET ?
        `).all(req.user.id, limit, offset);
        
        const total = database.prepare(
            'SELECT COUNT(*) as count FROM chats WHERE user_id = ?'
        ).get(req.user.id).count;
        
        res.json({
            success: true,
            chats,
            pagination: {
                total,
                page,
                limit,
                totalPages: Math.ceil(total / limit)
            }
        });
        
    } catch (error) {
        console.error('[Sessions List Error]', error);
        res.status(500).json({
            error: '获取会话列表失败'
        });
    }
});

/**
 * POST /api/sessions
 * 创建新会话
 */
router.post('/', (req, res) => {
    try {
        const database = getDB();
        const { title, agentId, model } = req.body;
        
        const chatId = uuidv4();
        const now = Math.floor(Date.now() / 1000);
        
        database.prepare(`
            INSERT INTO chats 
            (id, user_id, title, agent_id, model, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(
            chatId,
            req.user.id,  // 强制绑定当前用户!
            title || 'New Conversation',
            agentId || 'assistant',
            model || 'qwen3.6-27b',
            now,
            now
        );
        
        const chat = database.prepare(
            'SELECT * FROM chats WHERE id = ?'
        ).get(chatId);
        
        console.log(`[Session] 用户 ${req.user.username} 创建会话: ${chatId}`);
        
        res.status(201).json({
            success: true,
            chat
        });
        
    } catch (error) {
        console.error('[Session Create Error]', error);
        res.status(500).json({
            error: '创建会话失败'
        });
    }
});

/**
 * GET /api/sessions/:chatId
 * 获取会话详情 (含消息历史)
 */
router.get('/:chatId', (req, res) => {
    try {
        const database = getDB();
        const { chatId } = req.params;
        
        // 验证会话归属权 (数据隔离!)
        const chat = database.prepare(
            'SELECT * FROM chats WHERE id = ? AND user_id = ?'
        ).get(chatId, req.user.id);
        
        if (!chat) {
            return res.status(404).json({
                error: '会话不存在或无权访问'
            });
        }
        
        // 获取消息历史
        const messages = database.prepare(
            'SELECT * FROM messages WHERE chat_id = ? ORDER BY created_at ASC'
        ).all(chatId);
        
        res.json({
            success: true,
            chat,
            messages
        });
        
    } catch (error) {
        console.error('[Session Get Error]', error);
        res.status(500).json({
            error: '获取会话详情失败'
        });
    }
});

/**
 * PUT /api/sessions/:chatId
 * 更新会话信息
 */
router.put('/:chatId', (req, res) => {
    try {
        const database = getDB();
        const { chatId } = req.params;
        const { title, isPinned, isArchived, metadata } = req.body;
        
        // 验证归属权
        const existing = database.prepare(
            'SELECT id FROM chats WHERE id = ? AND user_id = ?'
        ).get(chatId, req.user.id);
        
        if (!existing) {
            return res.status(404).json({
                error: '会话不存在或无权访问'
            });
        }
        
        const now = Math.floor(Date.now() / 1000);
        
        database.prepare(`
            UPDATE chats SET 
                title = COALESCE(?, title),
                is_pinned = COALESCE(?, is_pinned),
                is_archived = COALESCE(?, is_archived),
                metadata = COALESCE(?, metadata),
                updated_at = ?
            WHERE id = ?
        `).run(
            title,
            isPinned !== undefined ? (isPinned ? 1 : 0) : undefined,
            isArchived !== undefined ? (isArchived ? 1 : 0) : undefined,
            metadata ? JSON.stringify(metadata) : undefined,
            now,
            chatId
        );
        
        const updatedChat = database.prepare(
            'SELECT * FROM chats WHERE id = ?'
        ).get(chatId);
        
        res.json({
            success: true,
            chat: updatedChat
        });
        
    } catch (error) {
        console.error('[Session Update Error]', error);
        res.status(500).json({
            error: '更新会话失败'
        });
    }
});

/**
 * DELETE /api/sessions/:chatId
 * 删除会话
 */
router.delete('/:chatId', (req, res) => {
    try {
        const database = getDB();
        const { chatId } = req.params;
        
        // 验证归属权并删除 (级联删除消息)
        const result = database.prepare(
            'DELETE FROM chats WHERE id = ? AND user_id = ?'
        ).run(chatId, req.user.id);
        
        if (result.changes === 0) {
            return res.status(404).json({
                error: '会话不存在或无权访问'
            });
        }
        
        console.log(`[Session] 用户 ${req.user.username} 删除会话: ${chatId}`);
        
        res.json({
            success: true,
            message: '会话已删除'
        });
        
    } catch (error) {
        console.error('[Session Delete Error]', error);
        res.status(500).json({
            error: '删除会话失败'
        });
    }
});

module.exports = router;
