const fs = require('fs');
const path = require('path');

const DATA_BASE_PATH = process.env.DATA_PATH || './data';

/**
 * 清理和验证文件名,防止路径遍历攻击
 * @private
 */
function _sanitizeFileName(fileName) {
    if (!fileName || typeof fileName !== 'string') {
        throw new Error('文件名不能为空');
    }
    
    // 移除路径分隔符和特殊字符
    const sanitized = fileName
        .replace(/\.\./g, '')      // 移除 ..
        .replace(/[\/\\]/g, '')     // 移除 / 和 \
        .replace(/^\.+/, '')       // 移除开头的 .
        .replace(/\0/g, '');         // 移除null字节
    
    if (sanitized === '' || sanitized !== fileName) {
        throw new Error('无效的文件名: 包含非法字符');
    }
    
    // 限制文件名长度
    if (sanitized.length > 255) {
        throw new Error('文件名过长 (最大255字符)');
    }
    
    // 只允许字母、数字、连字符、下划线、点和中文
    if (!/^[\w\-\.\u4e00-\u9fa5]+$/.test(sanitized)) {
        throw new Error('文件名包含不允许的字符');
    }
    
    return sanitized;
}

/**
 * 验证路径是否在允许的目录内 (二次防护)
 * @private
 */
function _validatePath(targetPath, allowedBasePath) {
    const resolvedTarget = path.resolve(targetPath);
    const resolvedBase = path.resolve(allowedBasePath);
    
    if (!resolvedTarget.startsWith(resolvedBase)) {
        throw new Error('访问被拒绝: 路径不在允许的目录内');
    }
    
    return resolvedTarget;
}

class UserDataService {
    
    /**
     * 获取用户数据根目录
     */
    getUserDataPath(userId) {
        return path.join(DATA_BASE_PATH, 'users', userId);
    }
    
    /**
     * 获取用户Hermes记忆目录
     */
    getUserMemoryPath(userId) {
        return path.join(this.getUserDataPath(userId), 'hermes', 'memory');
    }
    
    /**
     * 获取用户Hermes Skills目录
     */
    getUserSkillsPath(userId) {
        return path.join(this.getUserDataPath(userId), 'hermes', 'skills');
    }
    
    /**
     * 获取用户配置文件路径
     */
    getUserConfigPath(userId) {
        return path.join(this.getUserDataPath(userId), 'config', 'config.json');
    }
    
    /**
     * 获取Admin总技能库路径
     */
    getAdminSkillLibraryPath() {
        return path.join(DATA_BASE_PATH, 'admin', 'skill-library');
    }
    
    /**
     * 检查用户目录是否存在
     */
    userDirectoryExists(userId) {
        const userPath = this.getUserDataPath(userId);
        return fs.existsSync(userPath);
    }
    
    /**
     * 确保用户目录存在 (不存在则创建)
     */
    ensureUserDirectories(userId) {
        const userPath = this.getUserDataPath(userId);
        
        if (!fs.existsSync(userPath)) {
            // 创建完整目录结构
            const dirs = [
                userPath,
                this.getUserMemoryPath(userId),
                this.getUserSkillsPath(userId),
                path.join(userPath, 'chats'),
                path.join(userPath, 'uploads'),
                path.join(userPath, 'config')
            ];
            
            dirs.forEach(dir => {
                if (!fs.existsSync(dir)) {
                    fs.mkdirSync(dir, { recursive: true });
                }
            });
            
            // 创建默认配置
            this._createDefaultConfig(userId);
            
            console.log(`[UserData] 用户 ${userId} 目录已创建`);
        }
    }
    
    /**
     * 获取用户配置
     */
    getUserConfig(userId) {
        const configPath = this.getUserConfigPath(userId);
        
        try {
            if (fs.existsSync(configPath)) {
                const content = fs.readFileSync(configPath, 'utf8');
                return JSON.parse(content);
            }
        } catch (error) {
            console.error(`[UserData] 读取用户${userId}配置失败:`, error.message);
        }
        
        return this._getDefaultConfig(userId);
    }
    
    /**
     * 更新用户配置
     */
    updateUserConfig(userId, configUpdates) {
        const configPath = this.getUserConfigPath(userId);
        const currentConfig = this.getUserConfig(userId);
        
        const newConfig = {
            ...currentConfig,
            ...configUpdates,
            updatedAt: new Date().toISOString()
        };
        
        fs.writeFileSync(configPath, JSON.stringify(newConfig, null, 2), 'utf8');
        
        console.log(`[UserData] 用户 ${userId} 配置已更新`);
        
        return newConfig;
    }
    
    /**
     * 列出用户的Hermes Skills
     */
    listUserSkills(userId) {
        const skillsPath = this.getUserSkillsPath(userId);
        
        if (!fs.existsSync(skillsPath)) {
            return [];
        }
        
        try {
            const items = fs.readdirSync(skillsPath, { withFileTypes: true });
            
            return items
                .filter(item => item.isDirectory())
                .map(dir => {
                    const skillPath = path.join(skillsPath, dir.name);
                    const manifestPath = path.join(skillPath, 'manifest.json');
                    
                    let manifest = {};
                    if (fs.existsSync(manifestPath)) {
                        try {
                            manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
                        } catch (e) {}
                    }
                    
                    return {
                        name: dir.name,
                        path: skillPath,
                        createdAt: manifest.createdAt || fs.statSync(skillPath).birthtime.toISOString(),
                        updatedAt: manifest.updatedAt || fs.statSync(skillPath).mtime.toISOString(),
                        description: manifest.description || '',
                        version: manifest.version || '1.0.0'
                    };
                })
                .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
                
        } catch (error) {
            console.error(`[UserData] 列出用户${userId}Skills失败:`, error.message);
            return [];
        }
    }
    
    /**
     * 列出用户的Hermes Memory文件
     */
    listUserMemories(userId) {
        const memoryPath = this.getUserMemoryPath(userId);
        
        if (!fs.existsSync(memoryPath)) {
            return [];
        }
        
        try {
            const files = fs.readdirSync(memoryPath)
                .filter(file => file.endsWith('.json') || file.endsWith('.md'))
                .map(file => {
                    const filePath = path.join(memoryPath, file);
                    const stat = fs.statSync(filePath);
                    
                    return {
                        name: file,
                        path: filePath,
                        size: stat.size,
                        createdAt: stat.birthtime.toISOString(),
                        modifiedAt: stat.mtime.toISOString()
                    };
                })
                .sort((a, b) => new Date(b.modifiedAt) - new Date(a.modifiedAt));
            
            return files;
        } catch (error) {
            console.error(`[UserData] 列出用户${userId}记忆失败:`, error.message);
            return [];
        }
    }
    
    /**
     * 读取用户记忆内容
     */
    readUserMemory(userId, memoryName) {
        // 安全清理文件名
        const safeName = _sanitizeFileName(memoryName);
        const memoryPath = _validatePath(
            path.join(this.getUserMemoryPath(userId), safeName),
            this.getUserMemoryPath(userId)
        );
        
        if (!fs.existsSync(memoryPath)) {
            throw new Error(`记忆文件不存在: ${safeName}`);
        }
        
        try {
            return fs.readFileSync(memoryPath, 'utf8');
        } catch (error) {
            throw new Error(`读取记忆失败: ${error.message}`);
        }
    }
    
    /**
     * 写入用户记忆
     */
    writeUserMemory(userId, memoryName, content) {
        // 安全清理文件名
        const safeName = _sanitizeFileName(memoryName);
        const memoryPath = _validatePath(
            path.join(this.getUserMemoryPath(userId), safeName),
            this.getUserMemoryPath(userId)
        );
        
        // 确保目录存在
        this.ensureUserDirectories(userId);
        
        try {
            fs.writeFileSync(memoryPath, content, 'utf8');
            return { success: true, path: memoryPath };
        } catch (error) {
            throw new Error(`写入记忆失败: ${error.message}`);
        }
    }
    
    /**
     * 获取用户磁盘使用情况
     */
    getUserDiskUsage(userId) {
        const userPath = this.getUserDataPath(userId);
        
        if (!fs.existsSync(userPath)) {
            return { totalSize: 0, breakdown: {} };
        }
        
        const breakdown = {};
        let totalSize = 0;
        
        const calcDirSize = (dirPath) => {
            let size = 0;
            if (fs.existsSync(dirPath)) {
                const files = fs.readdirSync(dirPath, { recursive: true });
                for (const file of files) {
                    const filePath = path.join(dirPath, file);
                    try {
                        size += fs.statSync(filePath).size;
                    } catch (e) {}
                }
            }
            return size;
        };
        
        const subdirs = ['hermes/memory', 'hermes/skills', 'chats', 'uploads'];
        for (const subdir of subdirs) {
            const size = calcDirSize(path.join(userPath, subdir));
            breakdown[subdir] = size;
            totalSize += size;
        }
        
        return {
            totalSize,
            breakdown,
            formattedTotal: this._formatBytes(totalSize)
        };
    }
    
    /**
     * 删除用户所有数据 (谨慎使用!)
     */
    deleteAllUserData(userId) {
        const userPath = this.getUserDataPath(userId);
        
        if (fs.existsSync(userPath)) {
            fs.rmSync(userPath, { recursive: true, force: true });
            console.log(`[UserData] 用户 ${userId} 的所有数据已删除`);
            return { success: true };
        }
        
        return { success: true, message: '用户数据不存在' };
    }
    
    /**
     * @private
     */
    _getDefaultConfig(userId) {
        return {
            hermes: {
                memoryPath: this.getUserMemoryPath(userId),
                skillsPath: this.getUserSkillsPath(userId)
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
    }
    
    /**
     * @private
     */
    _createDefaultConfig(userId) {
        const config = this._getDefaultConfig(userId);
        const configPath = this.getUserConfigPath(userId);
        
        fs.writeFileSync(
            configPath,
            JSON.stringify(config, null, 2),
            'utf8'
        );
    }
    
    /**
     * @private
     */
    _formatBytes(bytes) {
        if (bytes === 0) return '0 B';
        const k = 1024;
        const sizes = ['B', 'KB', 'MB', 'GB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
    }
}

module.exports = new UserDataService();
