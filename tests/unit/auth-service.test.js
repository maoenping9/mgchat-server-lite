const authService = require('../../src/services/auth-service');
const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

// 测试数据库路径
const TEST_DB_PATH = path.join(__dirname, '..', 'test-data', 'test-auth.db');

describe('AuthService 单元测试', () => {
    
    beforeAll(() => {
        // 确保测试数据目录存在
        const testDir = path.dirname(TEST_DB_PATH);
        if (!fs.existsSync(testDir)) {
            fs.mkdirSync(testDir, { recursive: true });
        }
        
        // 删除旧的测试数据库
        if (fs.existsSync(TEST_DB_PATH)) {
            fs.unlinkSync(TEST_DB_PATH);
        }
    });
    
    describe('用户注册', () => {
        
        test('应该成功注册新用户', () => {
            const result = authService.register({
                username: 'testuser',
                email: 'test@example.com',
                password: 'Test123456',
                displayName: 'Test User'
            });
            
            expect(result).toHaveProperty('userId');
            expect(result).toHaveProperty('username', 'testuser');
            expect(result).toHaveProperty('role', 'user');
            expect(result).toHaveProperty('accessToken');
            expect(result).toHaveProperty('refreshToken');
        });
        
        test('应该拒绝重复的用户名', () => {
            // 先注册一个
            authService.register({
                username: 'duplicate',
                email: 'dup1@test.com',
                password: 'Test123456'
            });
            
            // 再注册相同的用户名应该失败
            expect(() => {
                authService.register({
                    username: 'duplicate',
                    email: 'dup2@test.com',
                    password: 'Test123456'
                });
            }).toThrow('用户名或邮箱已存在');
        });
        
        test('应该拒绝重复的邮箱', () => {
            authService.register({
                username: 'unique1',
                email: 'same@test.com',
                password: 'Test123456'
            });
            
            expect(() => {
                authService.register({
                    username: 'unique2',
                    email: 'same@test.com',
                    password: 'Test123456'
                });
            }).toThrow('用户名或邮箱已存在');
        });
        
        test('应该拒绝短密码 (< 8位)', () => {
            expect(() => {
                authService.register({
                    username: 'shortpwd',
                    email: 'short@test.com',
                    password: '123'  // 太短
                });
            }).toThrow();  // 应该抛出错误
        });
        
        test('应该自动创建用户数据目录', () => {
            const result = authService.register({
                username: 'dirtest',
                email: 'dir@test.com',
                password: 'Test123456'
            });
            
            const userPath = path.join(process.env.DATA_PATH, 'users', result.userId);
            expect(fs.existsSync(userPath)).toBe(true);
            expect(fs.existsSync(path.join(userPath, 'hermes', 'memory'))).toBe(true);
            expect(fs.existsSync(path.join(userPath, 'hermes', 'skills'))).toBe(true);
        });
    });
    
    describe('用户登录', () => {
        
        beforeEach(() => {
            // 每个测试前创建一个测试用户
            authService.register({
                username: 'loginuser',
                email: 'login@test.com',
                password: 'LoginPass123'
            });
        });
        
        test('应该支持用户名登录', () => {
            const result = authService.login({
                loginId: 'loginuser',
                password: 'LoginPass123'
            });
            
            expect(result).toHaveProperty('accessToken');
            expect(result.username).toBe('loginuser');
        });
        
        test('应该支持邮箱登录', () => {
            const result = authService.login({
                loginId: 'login@test.com',
                password: 'LoginPass123'
            });
            
            expect(result).toHaveProperty('accessToken');
            expect(result.email).toBe('login@test.com');
        });
        
        test('应该拒绝错误密码', () => {
            expect(() => {
                authService.login({
                    loginId: 'loginuser',
                    password: 'WrongPassword'
                });
            }).toThrow('密码错误');
        });
        
        test('应该拒绝不存在的用户', () => {
            expect(() => {
                authService.login({
                    loginId: 'nonexistent',
                    password: 'Test123456'
                });
            }).toThrow('用户名或密码错误');
        });
    });
    
    describe('Token 管理', () => {
        
        let testUser;
        
        beforeAll(() => {
            const result = authService.register({
                username: 'tokenuser',
                email: 'token@test.com',
                password: 'TokenPass123'
            });
            testUser = result;
        });
        
        test('验证Token应该返回用户信息', () => {
            const user = authService.verifyToken(testUser.accessToken);
            
            expect(user.id).toBe(testUser.userId);
            expect(user.username).toBe('tokenuser');
            expect(user.role).toBe('user');
        });
        
        test('刷新Token应该生成新的Token对', () => {
            const newTokens = authService.refreshToken(testUser.refreshToken);
            
            expect(newTokens).toHaveProperty('accessToken');
            expect(newTokens).toHaveProperty('refreshToken');
            expect(newTokens.accessToken).not.toBe(testUser.accessToken);
        });
        
        test('使用Access Token刷新应该失败', () => {
            expect(() => {
                authService.refreshToken(testUser.accessToken);
            }).toThrow('必须是 Refresh Token');
        });
        
        test('登出后Token应该在黑名单中', () => {
            authService.logout(testUser.accessToken);
            
            // 验证Token已被撤销
            expect(() => {
                authService.verifyToken(testUser.accessToken);
            }).toThrow('已被撤销');
        });
        
        test('重复登出不应该报错', () => {
            // 第一次登出
            authService.logout(testUser.accessToken);
            // 第二次登出 (应该静默成功)
            expect(() => {
                authService.logout(testUser.accessToken);
            }).not.toThrow();
        });
    });
    
    describe('管理员功能', () => {
        
        test('普通用户不能执行Admin操作', () => {
            const normalUser = { role: 'user' };
            
            expect(() => {
                authService.requireAdmin(normalUser);
            }).toThrow('需要管理员权限');
        });
        
        test('管理员可以执行Admin操作', () => {
            const adminUser = { role: 'admin' };
            
            expect(() => {
                authService.requireAdmin(adminUser);
            }).not.toThrow();
        });
        
        test('不能删除自己', () => {
            const userId = 'self-user-id';
            
            expect(() => {
                authService.deleteUser(userId, userId);  // 尝试删除自己
            }).toThrow('不能删除自己的账号');
        });
        
        test('listUsers 应该返回分页结果', () => {
            // 创建多个用户
            for (let i = 0; i < 5; i++) {
                authService.register({
                    username: `pageuser${i}`,
                    email: `page${i}@test.com`,
                    password: 'Test123456'
                });
            }
            
            const result = authService.listUsers(1, 2);
            
            expect(result.users.length).toBeLessThanOrEqual(2);
            expect(result).toHaveProperty('total');
            expect(result).toHaveProperty('page', 1);
        });
    });
    
    afterAll(() => {
        // 清理测试数据库
        if (fs.existsSync(TEST_DB_PATH)) {
            fs.unlinkSync(TEST_DB_PATH);
        }
        
        // 清理测试数据目录
        const testDataDir = path.join(__dirname, '..', 'test-data');
        if (fs.existsSync(testDataDir)) {
            fs.rmSync(testDataDir, { recursive: true, force: true });
        }
    });
});
