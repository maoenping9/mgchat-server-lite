/**
 * Unified Context Manager
 * 
 * Integrates VK memory system (L0/L1/L2) with MiroThinker context management strategies.
 * Supports:
 * - VK L0: Session-level memory (messages, metadata)
 * - VK L1: User preference layer (summary, context)
 * - VK L2: Knowledge base layer (knowledge, history)
 * - MiroThinker: keep_tool_result, compress_limit strategies
 */

const path = require('path');

class UnifiedContextManager {
    constructor(vkClient, options = {}) {
        this.vkClient = vkClient;
        this.keepToolResult = options.keepToolResult ?? -1;
        this.compressLimit = options.compressLimit || 0;
        this.maxToolIterations = options.maxToolIterations ?? 0;
        
        this.tokenUsage = {
            total_input_tokens: 0,
            total_output_tokens: 0,
            total_cache_read_tokens: 0,
            total_cache_write_tokens: 0
        };
    }

    async getContext(agentId, clawId, sessionId) {
        const agentPath = this.vkClient.getAgentPath(agentId, clawId);
        
        let l0 = { messages: [], metadata: {} };
        let l1 = {};
        let l2 = {};
        
        try {
            l0 = await this.vkClient.l0.get(agentPath, sessionId);
        } catch (e) {
            console.warn('[ContextManager] VK L0 get failed:', e.message);
        }
        
        try {
            l1 = await this.vkClient.l1.get(agentPath, sessionId);
        } catch (e) {}
        
        try {
            l2 = await this.vkClient.l2.get(agentPath);
        } catch (e) {}

        let messages = l0.messages || [];
        
        if (this.keepToolResult !== -1) {
            messages = this._filterToolResults(messages, this.keepToolResult);
        }
        
        if (this.compressLimit > 0) {
            const tokenCount = this._estimateTokens(messages);
            if (tokenCount > this.compressLimit) {
                messages = await this._compressContext(messages, l1, agentPath, sessionId);
            }
        }

        return {
            l0: { messages, metadata: l0.metadata || {} },
            l1: l1 || {},
            l2: l2 || {},
            tokenUsage: this.tokenUsage
        };
    }

    async saveContext(agentId, clawId, sessionId, data) {
        const agentPath = this.vkClient.getAgentPath(agentId, clawId);
        
        if (data.message) {
            try {
                await this.vkClient.l0.save(agentPath, sessionId, { message: data.message });
            } catch (e) {
                console.warn('[ContextManager] VK L0 save failed:', e.message);
            }
            
            const tokens = this._estimateTokens([data.message]);
            if (data.message.role === 'user') {
                this.tokenUsage.total_input_tokens += tokens;
            } else {
                this.tokenUsage.total_output_tokens += tokens;
            }
        }
        
        if (data.summary) {
            try {
                await this.vkClient.l1.setSummary(agentPath, sessionId, data.summary);
            } catch (e) {
                console.warn('[ContextManager] VK L1 summary save failed:', e.message);
            }
        }
        
        if (data.knowledge) {
            try {
                await this.vkClient.l2.addKnowledge(agentPath, data.knowledge.content, data.knowledge.metadata);
            } catch (e) {
                console.warn('[ContextManager] VK L2 knowledge save failed:', e.message);
            }
        }

        return { success: true };
    }

    async saveDeepResearchResult(agentId, clawId, sessionId, result) {
        const agentPath = this.vkClient.getAgentPath(agentId, clawId);
        
        if (result.content) {
            try {
                await this.vkClient.l0.save(agentPath, sessionId, {
                    message: {
                        role: 'assistant',
                        content: result.content,
                        metadata: {
                            type: 'deep_research',
                            turns: result.turns,
                            toolCount: result.toolHistory?.length || 0,
                            timestamp: Date.now()
                        }
                    }
                });
            } catch (e) {
                console.warn('[ContextManager] Save deep research result failed:', e.message);
            }
        }
        
        if (result.summary) {
            try {
                await this.vkClient.l1.setSummary(agentPath, sessionId, result.summary);
            } catch (e) {}
        }
        
        if (result.findings && result.findings.length > 0) {
            for (const finding of result.findings) {
                try {
                    await this.vkClient.l2.addKnowledge(agentPath, finding.content, {
                        type: 'deep_research_finding',
                        source: finding.source,
                        timestamp: Date.now(),
                        sessionId
                    });
                } catch (e) {}
            }
        }

        return { success: true };
    }

    async getSharedMemory(agentId, sessionId, options = {}) {
        const { includeOtherClaws = true, clawId = null } = options;
        
        const context = await this.getContext(agentId, clawId, sessionId);
        
        if (includeOtherClaws && clawId) {
            try {
                const allKnowledge = await this.vkClient.l2.get(
                    this.vkClient.getAgentPath(agentId, null)
                );
                
                if (allKnowledge?.knowledge) {
                    context.sharedKnowledge = allKnowledge.knowledge.filter(k => 
                        !k.metadata?.sessionId || k.metadata.sessionId !== sessionId
                    );
                }
            } catch (e) {}
        }

        return context;
    }

    _filterToolResults(messages, keepCount) {
        if (keepCount === -1) return messages;
        
        const messagesCopy = messages.map(m => ({ ...m }));
        
        const toolResultIndices = messagesCopy
            .map((m, i) => (m.role === 'tool' || (m.role === 'user' && m.metadata?.isToolResult)) ? i : -1)
            .filter(i => i >= 0);
        
        if (toolResultIndices.length <= keepCount) return messagesCopy;
        
        const indicesToKeep = new Set(toolResultIndices.slice(-keepCount));
        
        return messagesCopy.map((msg, i) => {
            if (indicesToKeep.has(i)) return msg;
            if (msg.role === 'tool' || (msg.role === 'user' && msg.metadata?.isToolResult)) {
                return { ...msg, content: '[工具结果已省略以节省 tokens]' };
            }
            return msg;
        });
    }

    _estimateTokens(messages) {
        let totalTokens = 0;
        for (const msg of messages) {
            const content = typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content);
            const chineseChars = (content.match(/[\u4e00-\u9fa5]/g) || []).length;
            const englishWords = (content.match(/[a-zA-Z]+/g) || []).length;
            totalTokens += chineseChars * 2 + englishWords;
        }
        return totalTokens;
    }

    async _compressContext(messages, l1, agentPath, sessionId) {
        if (l1?.summary) {
            const firstMsg = messages[0];
            const lastMsgs = messages.slice(-3);
            
            return [
                firstMsg,
                { role: 'user', content: `[历史摘要]\n${l1.summary}` },
                ...lastMsgs
            ];
        }
        
        const keepCount = Math.floor(messages.length * 0.3);
        return [messages[0], ...messages.slice(-keepCount)];
    }

    async generateFailureSummary(messages, agentPath, sessionId) {
        const lastMessages = messages.slice(-10);
        const conversationStr = lastMessages
            .map(m => `${m.role}: ${typeof m.content === 'string' ? m.content.substring(0, 500) : JSON.stringify(m.content).substring(0, 500)}`)
            .join('\n\n');
        
        const summary = `失败类型: [未完成/被阻塞/方向错误/格式遗漏]
发生了什么: 任务执行过程中遇到问题
有用的发现: ${conversationStr.substring(0, 1000)}`;
        
        try {
            await this.vkClient.l1.setSummary(agentPath, sessionId, summary);
        } catch (e) {}
        
        return summary;
    }

    getTokenUsage() {
        return { ...this.tokenUsage };
    }

    resetTokenUsage() {
        this.tokenUsage = {
            total_input_tokens: 0,
            total_output_tokens: 0,
            total_cache_read_tokens: 0,
            total_cache_write_tokens: 0
        };
    }
}

module.exports = { UnifiedContextManager };
