const express = require('express');
const router = express.Router();
const authService = require('../services/auth-service');

/**
 * POST /api/auth/signup
 * 用户注册
 */
router.post('/signup', (req, res) => {
    try {
        const { username, email, password, displayName } = req.body;
        
        // 输入验证
        if (!username || !email || !password) {
            return res.status(400).json({
                error: '缺少必填字段: username, email, password'
            });
        }
        
        if (password.length < 8) {
            return res.status(400).json({
                error: '密码至少需要8位字符'
            });
        }
        
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            return res.status(400).json({
                error: '邮箱格式无效'
            });
        }
        
        if (username.length < 3 || username.length > 30) {
            return res.status(400).json({
                error: '用户名长度必须在3-30位之间'
            });
        }
        
        // 注册用户
        const result = authService.register({
            username,
            email,
            password,
            displayName
        });
        
        console.log(`[Auth] 新用户注册: ${username} (${result.userId})`);
        
        res.status(201).json({
            success: true,
            message: '注册成功',
            ...result
        });
        
    } catch (error) {
        console.error('[Signup Error]', error.message);
        res.status(400).json({
            error: error.message
        });
    }
});

/**
 * POST /api/auth/signin
 * 用户登录
 */
router.post('/signin', (req, res) => {
    try {
        const { loginId, password, username } = req.body;
        const identifier = loginId || username;
        
        if (!identifier || !password) {
            return res.status(400).json({
                error: '请输入用户名/邮箱和密码'
            });
        }
        
        const result = authService.login({ loginId: identifier, password });
        
        console.log(`[Auth] 用户登录: ${result.username} (${result.userId})`);
        
        res.json({
            success: true,
            message: '登录成功',
            ...result
        });
        
    } catch (error) {
        console.error('[Signin Error]', error.message);
        res.status(401).json({
            error: error.message
        });
    }
});

/**
 * POST /api/auth/signout
 * 用户登出
 */
router.post('/signout', (req, res) => {
    try {
        const authHeader = req.headers.authorization;
        if (authHeader && authHeader.startsWith('Bearer ')) {
            authService.logout(authHeader.split(' ')[1]);
        }
        
        res.json({
            success: true,
            message: '已登出'
        });
        
    } catch (error) {
        console.error('[Signout Error]', error.message);
        res.status(500).json({
            error: error.message
        });
    }
});

/**
 * GET /api/auth/me
 * 获取当前用户信息
 */
router.get('/me', (req, res) => {
    try {
        const authHeader = req.headers.authorization;
        
        if (!authHeader) {
            return res.status(401).json({
                error: '未提供认证信息',
                code: 'NO_TOKEN'
            });
        }
        
        const user = authService.verifyToken(authHeader.split(' ')[1]);
        
        res.json({
            user: {
                id: user.id,
                username: user.username,
                email: user.email,
                displayName: user.display_name,
                role: user.role,
                avatarUrl: user.avatar_url,
                settings: JSON.parse(user.settings || '{}'),
                agentConfig: JSON.parse(user.agent_config || '{}')
            }
        });
        
    } catch (error) {
        res.status(401).json({
            error: error.message
        });
    }
});

/**
 * POST /api/auth/refresh
 * 刷新Token
 */
router.post('/refresh', (req, res) => {
    try {
        const { refreshToken } = req.body;
        
        if (!refreshToken) {
            return res.status(400).json({
                error: '缺少 refreshToken'
            });
        }
        
        const tokens = authService.refreshToken(refreshToken);
        
        res.json({
            success: true,
            message: 'Token刷新成功',
            ...tokens
        });
        
    } catch (error) {
        console.error('[Refresh Error]', error.message);
        res.status(401).json({
            error: error.message
        });
    }
});

module.exports = router;
