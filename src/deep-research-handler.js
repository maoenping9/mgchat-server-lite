/**
 * Deep Research Handler
 * 
 * Handles deep research tasks with multi-turn tool execution.
 * Integrates with VK memory for cross-session and cross-agent memory sharing.
 */

const { MiroThinkerClient } = require('./mirothinker-client');

class DeepResearchHandler {
    constructor(options = {}) {
        this.mirothinkerUrl = options.mirothinkerUrl || process.env.MIROTHINKER_URL || 'http://localhost:8081';
        this.maxTurns = options.maxTurns || 100;
        this.toolBlacklist = options.toolBlacklist || [];
        this.keepToolResult = options.keepToolResult ?? -1;
        this.compressLimit = options.compressLimit || 0;
        this.vkClient = options.vkClient;
        this.miroClient = new MiroThinkerClient(this.mirothinkerUrl);
    }

    async execute(query, context, onEvent) {
        const startTime = Date.now();
        const toolHistory = [];
        let finalContent = '';
        let turns = 0;

        try {
            const vkContext = await this._getVKContext(context);
            
            const result = await this.miroClient.executeWithCallback(
                query,
                { ...context, vkContext },
                { maxTurns: this.maxTurns },
                {
                    turnStart: async (data) => {
                        turns = data.turn;
                        if (onEvent?.turnStart) {
                            await onEvent.turnStart(data);
                        }
                    },
                    toolCall: async (data) => {
                        toolHistory.push({
                            name: data.toolName,
                            arguments: data.arguments,
                            timestamp: Date.now()
                        });
                        if (onEvent?.toolCall) {
                            await onEvent.toolCall(data);
                        }
                    },
                    toolResult: async (data) => {
                        if (toolHistory.length > 0) {
                            toolHistory[toolHistory.length - 1].result = data.result;
                            toolHistory[toolHistory.length - 1].success = data.success;
                        }
                        if (onEvent?.toolResult) {
                            await onEvent.toolResult(data);
                        }
                    },
                    complete: async (data) => {
                        finalContent = data.content;
                        if (onEvent?.complete) {
                            await onEvent.complete(data);
                        }
                    },
                    error: async (data) => {
                        if (onEvent?.error) {
                            await onEvent.error(data);
                        }
                    }
                }
            );

            const duration = Date.now() - startTime;
            
            const summary = await this._generateSummary(query, finalContent, toolHistory);
            
            if (this.vkClient && context.agentId && context.sessionId) {
                await this._saveToVK(context, {
                    content: finalContent,
                    summary,
                    toolHistory,
                    turns,
                    duration
                });
            }

            return {
                success: true,
                content: finalContent,
                summary,
                toolHistory,
                turns,
                duration,
                taskId: result.taskId
            };
        } catch (error) {
            const duration = Date.now() - startTime;
            console.error('[DeepResearch] Execution failed:', error);
            
            if (onEvent?.error) {
                await onEvent.error({ error: error.message });
            }
            
            return {
                success: false,
                error: error.message,
                toolHistory,
                turns,
                duration
            };
        }
    }

    async _getVKContext(context) {
        if (!this.vkClient || !context.agentId) return null;
        
        try {
            const agentPath = this.vkClient.getAgentPath(context.agentId, context.clawId);
            
            const l1 = await this.vkClient.l1.get(agentPath, context.sessionId);
            const l2 = await this.vkClient.l2.get(agentPath);
            
            return {
                userPreferences: l1?.preferences || {},
                previousSummary: l1?.summary || '',
                relevantKnowledge: (l2?.knowledge || []).slice(0, 5)
            };
        } catch (e) {
            console.warn('[DeepResearch] Failed to get VK context:', e.message);
            return null;
        }
    }

    async _generateSummary(query, content, toolHistory) {
        const toolsUsed = [...new Set(toolHistory.map(t => t.name))];
        const successfulTools = toolHistory.filter(t => t.success).length;
        
        return `深度研究摘要:
问题: ${query.substring(0, 200)}${query.length > 200 ? '...' : ''}
使用的工具: ${toolsUsed.join(', ')}
工具调用次数: ${toolHistory.length}
成功调用: ${successfulTools}/${toolHistory.length}
主要发现: ${content.substring(0, 500)}${content.length > 500 ? '...' : ''}`;
    }

    async _saveToVK(context, result) {
        const agentPath = this.vkClient.getAgentPath(context.agentId, context.clawId);
        
        try {
            await this.vkClient.l1.setSummary(agentPath, context.sessionId, result.summary);
        } catch (e) {
            console.warn('[DeepResearch] Failed to save summary to VK L1:', e.message);
        }
        
        if (result.toolHistory.length > 0) {
            const findings = this._extractFindings(result);
            for (const finding of findings) {
                try {
                    await this.vkClient.l2.addKnowledge(agentPath, finding.content, {
                        type: 'deep_research_finding',
                        source: finding.source,
                        sessionId: context.sessionId,
                        timestamp: Date.now()
                    });
                } catch (e) {
                    console.warn('[DeepResearch] Failed to save finding to VK L2:', e.message);
                }
            }
        }
        
        try {
            await this.vkClient.l0.save(agentPath, context.sessionId, {
                message: {
                    role: 'assistant',
                    content: result.content,
                    metadata: {
                        type: 'deep_research',
                        turns: result.turns,
                        duration: result.duration,
                        toolCount: result.toolHistory.length,
                        timestamp: Date.now()
                    }
                }
            });
        } catch (e) {
            console.warn('[DeepResearch] Failed to save to VK L0:', e.message);
        }
    }

    _extractFindings(result) {
        const findings = [];
        
        const searchTools = result.toolHistory.filter(t => 
            t.name && (t.name.includes('search') || t.name.includes('query'))
        );
        
        for (const tool of searchTools) {
            if (tool.result && typeof tool.result === 'string') {
                const preview = tool.result.substring(0, 500);
                findings.push({
                    content: preview,
                    source: tool.name
                });
            }
        }
        
        return findings.slice(0, 5);
    }

    async cancel(taskId) {
        return this.miroClient.cancelResearch(taskId);
    }
}

module.exports = { DeepResearchHandler };
