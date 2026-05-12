const { HermesProxy } = require('../hermes-proxy');
const userDataService = require('./user-data-service');
const path = require('path');
const fs = require('fs');

class HermesMultiUserService {
    
    constructor() {
        // 缓存用户的Hermes实例 (按userId)
        this.userInstances = new Map();
        
        // 默认Hermes配置 (从环境变量读取)
        this.defaultConfig = {
            url: process.env.HERMES_API_URL || 'http://localhost:8642/v1',
            apiKey: process.env.HERMES_API_KEY || '',
            model: process.env.HERMES_MODEL || 'qwen3.6-27b'
        };
    }
    
    /**
     * 获取或创建用户的Hermes实例
     * 每个用户拥有独立的Hermes Proxy实例,但共享底层API
     */
    getUserHermesInstance(userId) {
        if (this.userInstances.has(userId)) {
            return this.userInstances.get(userId);
        }
        
        // 确保用户目录存在
        userDataService.ensureUserDirectories(userId);
        
        // 获取用户配置
        const userConfig = userDataService.getUserConfig(userId);
        
        // 创建用户专属的Hermes实例
        const hermesConfig = {
            url: this.defaultConfig.url,
            apiKey: this.defaultConfig.apiKey,
            model: userConfig.agent?.defaultModel || this.defaultConfig.model,
            enabled: true
        };
        
        const hermesInstance = new HermesProxy(hermesConfig);
        
        // 绑定用户上下文
        hermesInstance._userId = userId;
        hermesInstance._memoryPath = userDataService.getUserMemoryPath(userId);
        hermesInstance._skillsPath = userDataService.getUserSkillsPath(userId);
        
        // 缓存实例
        this.userInstances.set(userId, hermesInstance);
        
        console.log(`[HermesMU] 为用户 ${userId} 创建Hermes实例`);
        
        return hermesInstance;
    }
    
    /**
     * 流式对话 (SSE)
     * 为用户提供独立的Hermes对话体验
     */
    async chatStream(userId, message, options = {}, onChunk, onToolCall, onDone, onError) {
        const hermesInstance = this.getUserHermesInstance(userId);
        
        // 构建用户专属的系统提示词 (包含用户配置)
        const systemPrompt = this._buildUserSystemPrompt(userId, options);
        
        // 加载用户记忆上下文
        const memoryContext = await this._loadUserMemoryContext(userId);
        
        // 合并历史消息
        const history = options.history || [];
        const allHistory = [
            ...(memoryContext ? [memoryContext] : []),
            ...history
        ];
        
        // 调用Hermes进行流式对话
        await hermesInstance.chatStream(
            message,
            {
                ...options,
                systemPrompt,
                history: allHistory,
                model: options.model || this.defaultConfig.model
            },
            onChunk,
            onToolCall,
            onDone,
            onError
        );
    }
    
    /**
     * 保存对话记忆到用户专属目录
     */
    async saveMemory(userId, memoryType, content) {
        const memoryPath = userDataService.getUserMemoryPath(userId);
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        
        let filename;
        switch (memoryType) {
            case 'conversation':
                filename = `conv-${timestamp}.json`;
                break;
            case 'summary':
                filename = `summary-${timestamp}.md`;
                break;
            case 'insight':
                filename = `insight-${timestamp}.md`;
                break;
            default:
                filename = `${memoryType}-${timestamp}.json`;
        }
        
        const filepath = path.join(memoryPath, filename);
        
        // 确保目录存在
        userDataService.ensureUserDirectories(userId);
        
        // 写入文件
        fs.writeFileSync(filepath, typeof content === 'string' ? content : JSON.stringify(content, null, 2), 'utf8');
        
        console.log(`[HermesMU] 用户 ${userId} 记忆已保存: ${filename}`);
        
        return { success: true, path: filepath, filename };
    }
    
    /**
     * 清除用户缓存实例
     */
    clearUserInstance(userId) {
        if (this.userInstances.has(userId)) {
            this.userInstances.delete(userId);
            console.log(`[HermesMU] 用户 ${userId} 的Hermes实例缓存已清除`);
        }
    }
    
    /**
     * 构建用户专属系统提示词
     * @private
     */
    _buildUserSystemPrompt(userId, options) {
        const userConfig = userDataService.getUserConfig(userId);
        
        const basePrompt = `你是一个AI助手,正在与用户 ${userConfig.preferences?.displayName || userId} 对话。
请根据用户的配置提供个性化的服务。`;

        let enhancedPrompt = basePrompt;
        
        // 注入用户偏好
        if (userConfig.preferences?.language) {
            enhancedPrompt += `\n\n请优先使用 ${userConfig.preferences.language} 语言回复。`;
        }
        
        // 注入Agent配置
        if (userConfig.agent?.systemPrompt) {
            enhancedPrompt += `\n\n${userConfig.agent.systemPrompt}`;
        }
        
        // 注入额外的系统提示 (来自选项)
        if (options.systemPrompt) {
            enhancedPrompt += `\n\n${options.systemPrompt}`;
        }
        
        return enhancedPrompt;
    }
    
    /**
     * 加载用户记忆上下文
     * @private
     */
    async _loadUserMemoryContext(userId) {
        const memories = userDataService.listUserMemories(userId);
        
        if (memories.length === 0) {
            return null;
        }
        
        // 只取最近的几条记忆
        const recentMemories = memories.slice(0, 3);
        let contextContent = '';
        
        for (const mem of recentMemories) {
            try {
                const content = userDataService.readUserMemory(userId, mem.name);
                contextContent += `\n--- ${mem.name} (${mem.modifiedAt}) ---\n${content.substring(0, 500)}...\n`;
            } catch (e) {
                // ignore read errors
            }
        }
        
        if (contextContent) {
            return {
                role: 'system',
                content: `[用户历史记忆上下文]\n${contextContent}\n[结束记忆上下文]`
            };
        }
        
        return null;
    }
}

module.exports = new HermesMultiUserService();
