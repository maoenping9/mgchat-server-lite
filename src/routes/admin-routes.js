const express = require('express');
const router = express.Router();
const path = require('path');

const { authMiddleware, adminMiddleware } = require('../middleware/auth-middleware');
const adminService = require('../services/admin-service');

// 所有Admin路由需要认证 + 管理员权限
router.use(authMiddleware);
router.use(adminMiddleware);

/**
 * GET /api/admin/users
 * 获取所有用户列表 (含统计信息)
 */
router.get('/users', (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 20;
        
        const result = adminService.getAllUsersDetailed({ page, limit });
        
        res.json({
            success: true,
            ...result
        });
        
    } catch (error) {
        console.error('[Admin Users List Error]', error);
        res.status(500).json({
            error: error.message
        });
    }
});

/**
 * GET /api/admin/users/:userId
 * 获取用户完整数据 (Admin跨用户访问)
 */
router.get('/users/:userId', (req, res) => {
    try {
        const { userId } = req.params;
        const fullData = adminService.getUserFullData(userId);
        
        res.json({
            success: true,
            data: fullData
        });
        
    } catch (error) {
        console.error('[Admin User Data Error]', error);
        res.status(404).json({
            error: error.message
        });
    }
});

/**
 * PUT /api/admin/users/:userId/agent-config
 * 配置用户的Agent参数 (⭐ 核心功能)
 */
router.put('/users/:userId/agent-config', (req, res) => {
    try {
        const { userId } = req.params;
        const { agentConfig } = req.body;
        
        if (!agentConfig || typeof agentConfig !== 'object') {
            return res.status(400).json({
                error: '请提供有效的agentConfig对象'
            });
        }
        
        const result = adminService.configureUserAgent(userId, agentConfig);
        
        res.json({
            success: true,
            ...result
        });
        
    } catch (error) {
        console.error('[Admin Agent Config Error]', error);
        res.status(400).json({
            error: error.message
        });
    }
});

/**
 * PUT /api/admin/users/:userId/status
 * 更新用户状态 (启用/禁用)
 */
router.put('/users/:userId/status', (req, res) => {
    try {
        const { userId } = req.params;
        const { status } = req.body;
        
        if (!status) {
            return res.status(400).json({
                error: '请提供status参数 (active/suspended)'
            });
        }
        
        const result = adminService.updateUserStatus(status, userId, req.user.id);
        
        res.json({
            success: true,
            ...result
        });
        
    } catch (error) {
        console.error('[Admin User Status Error]', error);
        res.status(400).json({
            error: error.message
        });
    }
});

/**
 * DELETE /api/admin/users/:userId
 * 删除用户
 */
router.delete('/users/:userId', (req, res) => {
    try {
        const { userId } = req.params;
        const authService = require('../services/auth-service');
        
        const result = authService.deleteUser(userId, req.user.id);
        
        res.json(result);
        
    } catch (error) {
        console.error('[Admin Delete User Error]', error);
        res.status(400).json({
            error: error.message
        });
    }
});

/**
 * GET /api/admin/users/:userId/memories
 * 查看用户的记忆列表
 */
router.get('/users/:userId/memories', (req, res) => {
    try {
        const { userId } = req.params;
        const userDataService = require('../services/user-data-service');
        
        const memories = userDataService.listUserMemories(userId);
        
        res.json({
            success: true,
            memories
        });
        
    } catch (error) {
        res.status(500).json({
            error: error.message
        });
    }
});

/**
 * GET /api/admin/users/:userId/memories/:memoryName
 * 查看用户的具体记忆内容
 */
router.get('/users/:userId/memories/:memoryName', (req, res) => {
    try {
        const { userId, memoryName } = req.params;
        const result = adminService.viewUserMemory(userId, decodeURIComponent(memoryName));
        
        res.json(result);
        
    } catch (error) {
        res.status(404).json({
            error: error.message
        });
    }
});

/**
 * GET /api/admin/users/:userId/chats
 * 查看用户的对话列表
 */
router.get('/users/:userId/chats', (req, res) => {
    try {
        const { userId } = req.params;
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 20;
        
        const result = adminService.viewUserChats(userId, { page, limit });
        
        res.json({
            success: true,
            ...result
        });
        
    } catch (error) {
        res.status(500).json({
            error: error.message
        });
    }
});

/**
 * GET /api/admin/users/:userId/chats/:chatId
 * 查看用户的具体会话消息
 */
router.get('/users/:userId/chats/:chatId', (req, res) => {
    try {
        const { userId, chatId } = req.params;
        const result = adminService.viewUserChatMessages(userId, chatId);
        
        res.json({
            success: true,
            ...result
        });
        
    } catch (error) {
        res.status(404).json({
            error: error.message
        });
    }
});

/**
 * GET /api/admin/users/:userId/skills
 * 查看用户的Skills列表
 */
router.get('/users/:userId/skills', (req, res) => {
    try {
        const { userId } = req.params;
        const userDataService = require('../services/user-data-service');
        
        const skills = userDataService.listUserSkills(userId);
        
        res.json({
            success: true,
            skills
        });
        
    } catch (error) {
        res.status(500).json({
            error: error.message
        });
    }
});

/**
 * POST /api/admin/skills/aggregate
 * 手动触发Skill归集 (⭐ 核心功能)
 */
router.post('/skills/aggregate', async (req, res) => {
    try {
        const skillAggregatorService = require('../services/skill-aggregator-service');
        
        console.log(`[Admin] 手动触发Skill归集, 操作者: ${req.user.username}`);
        
        const result = await skillAggregatorService.aggregateAllUserSkills(req.user.id);
        
        res.json({
            success: true,
            message: 'Skill归集完成',
            ...result
        });
        
    } catch (error) {
        console.error('[Admin Skill Aggregate Error]', error);
        res.status(500).json({
            error: error.message
        });
    }
});

/**
 * GET /api/admin/skill-library
 * 查看总技能库
 */
router.get('/skill-library', (req, res) => {
    try {
        const userDataService = require('../services/user-data-service');
        const libraryPath = userDataService.getAdminSkillLibraryPath();
        
        if (!fs.existsSync(libraryPath)) {
            return res.json({
                success: true,
                skills: [],
                total: 0
            });
        }
        
        const skills = fs.readdirSync(libraryPath, { withFileTypes: true })
            .filter(item => item.isDirectory())
            .map(dir => {
                const skillPath = path.join(libraryPath, dir.name);
                const manifestPath = path.join(skillPath, 'manifest.json');
                
                let manifest = {};
                if (fs.existsSync(manifestPath)) {
                    try {
                        manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
                    } catch (e) {}
                }
                
                return {
                    name: dir.name,
                    sourceUsers: manifest.sourceUsers || [],
                    aggregatedAt: manifest.aggregatedAt || null,
                    description: manifest.description || ''
                };
            });
        
        res.json({
            success: true,
            skills,
            total: skills.length
        });
        
    } catch (error) {
        res.status(500).json({
            error: error.message
        });
    }
});

module.exports = router;
