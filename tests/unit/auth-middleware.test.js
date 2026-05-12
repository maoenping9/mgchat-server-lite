const { authMiddleware, adminMiddleware, optionalAuthMiddleware } = require('../../src/middleware/auth-middleware');
const authService = require('../../src/services/auth-service');
const express = require('express');
const request = require('supertest');

describe('AuthMiddleware 测试', () => {
    
    let app;
    let testUser;
    
    beforeAll(async () => {
        // 创建测试用户
        const result = authService.register({
            username: 'middlewareuser',
            email: 'mid@test.com',
            password: 'MidPass123'
        });
        testUser = result;
        
        // 创建Express应用
        app = express();
        app.use(express.json());
        
        // 受保护的路由
        app.get('/protected', authMiddleware, (req, res) => {
            res.json({ user: req.user.username });
        });
        
        // Admin路由
        app.get('/admin', authMiddleware, adminMiddleware, (req, res) => {
            res.json({ message: 'Admin access granted' });
        });
        
        // 可选认证路由
        app.get('/optional', optionalAuthMiddleware, (req, res) => {
            res.json({
                authenticated: !!req.user,
                user: req.user ? req.user.username : null
            });
        });
    });
    
    describe('authMiddleware', () => {
        
        test('没有Token应该返回401', async () => {
            const response = await request(app)
                .get('/protected')
                .expect(401);
            
            expect(response.body.error).toBe('未提供认证信息');
            expect(response.body.code).toBe('NO_TOKEN');
        });
        
        test('无效的Token格式应该返回401', async () => {
            const response = await request(app)
                .get('/protected')
                .set('Authorization', 'InvalidFormat token123')
                .expect(401);
            
            expect(response.body.error).toBe('无效的认证格式');
        });
        
        test('有效的Token应该允许访问', async () => {
            const response = await request(app)
                .get('/protected')
                .set('Authorization', `Bearer ${testUser.accessToken}`)
                .expect(200);
            
            expect(response.body.user).toBe('middlewareuser');
        });
        
        test('过期的Token应该返回401', async () => {
            // 手动创建一个过期的token (使用很小的expiresIn)
            const jwt = require('jsonwebtoken');
            const expiredToken = jwt.sign(
                { sub: testUser.userId, role: 'user', type: 'access' },
                process.env.JWT_SECRET,
                { expiresIn: '-1s' }  // 已过期
            );
            
            const response = await request(app)
                .get('/protected')
                .set('Authorization', `Bearer ${expiredToken}`)
                .expect(401);
            
            expect(response.body.code).toBe('TOKEN_EXPIRED');
        });
        
        test('被撤销的Token应该返回401', async () => {
            // 先登出使Token失效
            authService.logout(testUser.accessToken);
            
            const response = await request(app)
                .get('/protected')
                .set('Authorization', `Bearer ${testUser.accessToken}`)
                .expect(401);
            
            expect(response.body.code).toBe('TOKEN_REVOKED');
        });
    });
    
    describe('adminMiddleware', () => {
        
        test('普通用户访问Admin路由应该返回403', async () => {
            // 重新登录获取新Token
            const loginResult = authService.login({
                loginId: 'middlewareuser',
                password: 'MidPass123'
            });
            
            const response = await request(app)
                .get('/admin')
                .set('Authorization', `Bearer ${loginResult.accessToken}`)
                .expect(403);
            
            expect(response.body.error).toContain('管理员权限');
        });
        
        test('未认证用户访问Admin路由应该返回401', async () => {
            const response = await request(app)
                .get('/admin')
                .expect(401);
        });
    });
    
    describe('optionalAuthMiddleware', () => {
        
        test('没有Token也应该允许访问', async () => {
            const response = await request(app)
                .get('/optional')
                .expect(200);
            
            expect(response.body.authenticated).toBe(false);
            expect(response.body.user).toBeNull();
        });
        
        test('有有效Token时应该设置用户信息', async () => {
            const loginResult = authService.login({
                loginId: 'middlewareuser',
                password: 'MidPass123'
            });
            
            const response = await request(app)
                .get('/optional')
                .set('Authorization', `Bearer ${loginResult.accessToken}`)
                .expect(200);
            
            expect(response.body.authenticated).toBe(true);
            expect(response.body.user).toBe('middlewareuser');
        });
        
        test('无效Token不应该阻止访问', async () => {
            const response = await request(app)
                .get('/optional')
                .set('Authorization', 'Bearer invalid-token')
                .expect(200);
            
            expect(response.body.authenticated).toBe(false);
        });
    });
});
