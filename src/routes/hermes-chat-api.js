const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const Database = require('better-sqlite3');
const path = require('path');

const { authMiddleware } = require('../middleware/auth-middleware');
const hermesMultiUserService = require('../services/hermes-multiuser-service');

router.use(authMiddleware);

// 数据库连接
const DB_PATH = path.join(process.env.DATA_PATH || './data', 'mgchat-multiuser.db');

/**
 * POST /api/chat/stream
 * Hermes风格SSE流式对话
 * 
 * 功能特点:
 * - 自动保存到用户专属会话 (数据隔离!)
 * - 流式输出 (SSE)
 * - 支持工具调用事件
 * - 自动保存记忆
 */
router.post('/stream', async (req, res) => {
    try {
        const { message, chatId, agentId, model, saveMemory } = req.body;
        
        if (!message) {
            return res.status(400).json({
                error: '消息不能为空'
            });
        }
        
        // 使用try-finally确保数据库连接一定关闭
        let database;
        try {
            database = new Database(DB_PATH);
            database.pragma('journal_mode = WAL');
        
        let currentChatId = chatId;
        
        // 如果没有chatId,自动创建新会话
        if (!currentChatId) {
            currentChatId = uuidv4();
            const now = Math.floor(Date.now() / 1000);
            
            database.prepare(`
                INSERT INTO chats 
                (id, user_id, title, agent_id, model, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
            `).run(
                currentChatId,
                req.user.id,
                message.substring(0, 30) + '...',
                agentId || 'assistant',
                model || 'qwen3.6-27b',
                now,
                now
            );
        }
        
        // 保存用户消息
        const userMsgId = uuidv4();
        database.prepare(`
            INSERT INTO messages (id, chat_id, role, content, created_at)
            VALUES (?, ?, 'user', ?, ?)
        `).run(userMsgId, currentChatId, message, Math.floor(Date.now() / 1000));
        
        // 设置SSE响应头
        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        
        // 获取历史消息 (最近20条)
        const history = database.prepare(`
            SELECT role, content FROM messages 
            WHERE chat_id = ? 
            ORDER BY created_at ASC 
            LIMIT 20
        `).all(currentChatId);
        
        // 开始流式输出
        let fullResponse = '';
        const assistantMsgId = uuidv4();
        
        // 预先插入空的助手消息 (稍后更新内容)
        database.prepare(`
            INSERT INTO messages (id, chat_id, role, content, created_at)
            VALUES (?, ?, 'assistant', '', ?)
        `).run(assistantMsgId, currentChatId, Math.floor(Date.now() / 1000));
        
        // 调用Hermes多用户服务进行流式对话
        await hermesMultiUserService.chatStream(
            req.user.id,
            message,
            {
                history: history.map(h => ({ role: h.role, content: h.content })),
                model: model || 'qwen3.6-27b',
                agentId: agentId || 'assistant'
            },
            // onChunk - 文本块回调
            (chunk) => {
                fullResponse += chunk;
                
                // 发送SSE事件
                const eventData = JSON.stringify({
                    type: 'content',
                    delta: chunk,
                    msgId: assistantMsgId,
                    chatId: currentChatId
                });
                
                res.write(`data: ${eventData}\n\n`);
            },
            // onToolCall - 工具调用回调
            (toolCallData) => {
                const toolEventData = JSON.stringify({
                    type: 'tool_call',
                    toolName: toolCallData.tool_name,
                    args: toolCallData.args,
                    callId: toolCallData.call_id,
                    chatId: currentChatId
                });
                
                res.write(`data: ${toolEventData}\n\n`);
            },
            // onDone - 完成回调
            async () => {
                // 更新助手消息内容
                database.prepare(`
                    UPDATE messages SET content = ? WHERE id = ?
                `).run(fullResponse, assistantMsgId);
                
                // 更新会话时间
                database.prepare(`
                    UPDATE chats SET updated_at = ? WHERE id = ?
                `).run(Math.floor(Date.now() / 1000), currentChatId);
                
                // 发送完成事件
                const doneData = JSON.stringify({
                    type: 'done',
                    msgId: assistantMsgId,
                    chatId: currentChatId,
                    content: fullResponse
                });
                
                res.write(`data: ${doneData}\n\n`);
                res.write('data: [DONE]\n\n');
                res.end();
                
                // 可选: 保存对话记忆
                if (saveMemory !== false) {
                    try {
                        await hermesMultiUserService.saveMemory(
                            req.user.id,
                            'conversation',
                            {
                                chatId: currentChatId,
                                userMessage: message,
                                assistantResponse: fullResponse,
                                timestamp: new Date().toISOString()
                            }
                        );
                    } catch (memError) {
                        console.error('[HermesChat] 保存记忆失败:', memError.message);
                    }
                }
                
                database.close();
            },
            // onError - 错误回调
            (error) => {
                console.error('[HermesChat Stream Error]', error);
                
                const errorData = JSON.stringify({
                    type: 'error',
                    error: error.message,
                    chatId: currentChatId
                });
                
                if (!res.headersSent) {
                    res.status(500).json({ error: error.message });
                } else {
                    res.write(`data: ${errorData}\n\n`);
                    res.end();
                }
                
                database.close();
            }
        );
        
        } finally {
            // 确保数据库连接一定关闭 (防止连接泄漏)
            if (database) {
                try {
                    database.close();
                } catch (e) {
                    // 忽略关闭错误
                }
            }
        }
        
    } catch (error) {
        console.error('[HermesChat Init Error]', error);
        
        if (!res.headersSent) {
            res.status(500).json({
                error: error.message
            });
        }
    }
});

module.exports = router;
