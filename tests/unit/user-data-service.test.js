const userDataService = require('../../src/services/user-data-service');
const path = require('path');
const fs = require('fs');

describe('UserDataService 安全性测试', () => {
    
    const TEST_USER_ID = 'test-security-user-001';
    
    beforeAll(() => {
        // 确保测试用户目录存在
        userDataService.ensureUserDirectories(TEST_USER_ID);
    });
    
    describe('路径遍历攻击防护', () => {
        
        test('应该拒绝包含 .. 的文件名', () => {
            expect(() => {
                userDataService.readUserMemory(TEST_USER_ID, '../../etc/passwd');
            }).toThrow();
        });
        
        test('应该拒绝包含 / 的文件名', () => {
            expect(() => {
                userDataService.readUserMemory(TEST_USER_ID, 'subdir/file.txt');
            }).toThrow('包含不允许的字符');
        });
        
        test('应该拒绝包含 \\ 的文件名', () => {
            expect(() => {
                userDataService.readUserMemory(TEST_USER_ID, 'windows\\path.txt');
            }).toThrow('包含不允许的字符');
        });
        
        test('应该拒绝空文件名', () => {
            expect(() => {
                userDataService.readUserMemory(TEST_USER_ID, '');
            }).toThrow('文件名不能为空');
        });
        
        test('应该拒绝过长的文件名 (>255字符)', () => {
            const longName = 'a'.repeat(256);
            expect(() => {
                userDataService.readUserMemory(TEST_USER_ID, longName);
            }).toThrow('文件名过长');
        });
        
        test('应该拒绝包含 null 字节的文件名', () => {
            expect(() => {
                userDataService.readUserMemory(TEST_USER_ID, 'file\0name.txt');
            }).toThrow();
        });
        
        test('应该允许合法的文件名', () => {
            // 不应该抛出异常
            expect(() => {
                userDataService.readUserMemory(TEST_USER_ID, 'memory-2024-01-01.json');
            }).not.toThrow();
            
            expect(() => {
                userDataService.readUserMemory(TEST_USER_ID, 'summary.md');
            }).not.toThrow();
            
            expect(() => {
                userDataService.readUserMemory(TEST_USER_ID, '中文记忆.md');
            }).not.toThrow();
        });
    });
    
    describe('写入操作安全检查', () => {
        
        test('写入时也应该进行路径验证', () => {
            expect(() => {
                userDataService.writeUserMemory(
                    TEST_USER_ID,
                    '../../../tmp/evil.txt',
                    'malicious content'
                );
            }).toThrow();
        });
        
        test('正常写入应该成功', () => {
            const result = userDataService.writeUserMemory(
                TEST_USER_ID,
                'test-memory.json',
                JSON.stringify({ test: 'data' })
            );
            
            expect(result.success).toBe(true);
            expect(result.path).toContain('test-memory.json');
        });
        
        test('读取刚写入的文件应该成功', () => {
            const content = userDataService.readUserMemory(TEST_USER_ID, 'test-memory.json');
            const parsed = JSON.parse(content);
            expect(parsed.test).toBe('data');
        });
    });
    
    describe('目录结构安全性', () => {
        
        test('getUserDataPath 应该返回标准化路径', () => {
            const userPath = userDataService.getUserDataPath(TEST_USER_ID);
            
            // 应该是绝对路径
            expect(path.isAbsolute(userPath)).toBe(true);
            
            // 应该在 data/users/ 下
            expect(userPath).toContain(path.join('users', TEST_USER_ID));
        });
        
        test('不同用户的路径应该完全隔离', () => {
            const user1Path = userDataService.getUserDataPath('user-001');
            const user2Path = userDataService.getUserDataPath('user-002');
            
            expect(user1Path).not.toBe(user2Path);
        });
        
        test('Admin技能库路径应该是独立的', () => {
            const libraryPath = userDataService.getAdminSkillLibraryPath();
            
            expect(libraryPath).toContain('admin');
            expect(libraryPath).toContain('skill-library');
        });
    });
    
    afterAll(() => {
        // 清理测试数据
        const testDataDir = path.join(process.env.DATA_PATH || './data', 'users', TEST_USER_ID);
        if (fs.existsSync(testDataDir)) {
            fs.rmSync(testDataDir, { recursive: true, force: true });
        }
    });
});
