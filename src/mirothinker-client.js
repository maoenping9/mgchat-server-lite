/**
 * MiroThinker Client
 * 
 * HTTP client for MiroThinker deep research service.
 * Supports streaming events via SSE.
 */

const http = require('http');
const https = require('https');

class MiroThinkerClient {
    constructor(baseUrl, options = {}) {
        this.baseUrl = baseUrl || process.env.MIROTHINKER_URL || 'http://localhost:8081';
        this.timeout = options.timeout || 300000;
        this.apiKey = options.apiKey || process.env.MIROTHINKER_API_KEY || '';
    }

    _getHttpModule() {
        return this.baseUrl.startsWith('https') ? https : http;
    }

    _parseUrl(url) {
        const parsed = new URL(url);
        return {
            hostname: parsed.hostname,
            port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
            path: parsed.pathname + parsed.search,
            protocol: parsed.protocol
        };
    }

    async healthCheck() {
        return new Promise((resolve, reject) => {
            const url = this._parseUrl(`${this.baseUrl}/health`);
            const httpModule = this._getHttpModule();
            
            const req = httpModule.request({
                ...url,
                method: 'GET',
                timeout: 5000
            }, (res) => {
                let data = '';
                res.on('data', chunk => data += chunk);
                res.on('end', () => {
                    try {
                        resolve(JSON.parse(data));
                    } catch (e) {
                        resolve({ status: 'error', raw: data });
                    }
                });
            });
            
            req.on('error', reject);
            req.on('timeout', () => { req.destroy(); reject(new Error('Health check timeout')); });
            req.end();
        });
    }

    async executeDeepResearch(query, context = {}, options = {}) {
        const maxTurns = options.maxTurns || 50;
        const requestBody = JSON.stringify({
            query,
            context: {
                sessionId: context.sessionId,
                userId: context.userId,
                agentId: context.agentId,
                vkContext: context.vkContext
            },
            options: { maxTurns, stream: true }
        });

        return new Promise((resolve, reject) => {
            const url = this._parseUrl(`${this.baseUrl}/api/research/stream`);
            const httpModule = this._getHttpModule();

            const req = httpModule.request({
                ...url,
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Content-Length': Buffer.byteLength(requestBody),
                    ...(this.apiKey ? { 'Authorization': `Bearer ${this.apiKey}` } : {})
                },
                timeout: this.timeout
            }, (res) => {
                resolve({
                    statusCode: res.statusCode,
                    headers: res.headers,
                    body: res
                });
            });

            req.on('error', reject);
            req.on('timeout', () => { req.destroy(); reject(new Error('Request timeout')); });
            req.write(requestBody);
            req.end();
        });
    }

    async *streamEvents(response) {
        const { body } = response;
        let buffer = '';

        for await (const chunk of body) {
            buffer += chunk.toString();
            const lines = buffer.split('\n');
            buffer = lines.pop() || '';

            for (const line of lines) {
                if (line.startsWith('data: ')) {
                    try {
                        const data = JSON.parse(line.substring(6));
                        yield data;
                    } catch (e) {
                        console.warn('[MiroThinker] Failed to parse event:', line);
                    }
                }
            }
        }

        if (buffer.startsWith('data: ')) {
            try {
                yield JSON.parse(buffer.substring(6));
            } catch (e) {}
        }
    }

    async cancelResearch(taskId) {
        return new Promise((resolve, reject) => {
            const url = this._parseUrl(`${this.baseUrl}/api/research/${taskId}/cancel`);
            const httpModule = this._getHttpModule();

            const req = httpModule.request({
                ...url,
                method: 'POST',
                timeout: 5000
            }, (res) => {
                let data = '';
                res.on('data', chunk => data += chunk);
                res.on('end', () => {
                    try { resolve(JSON.parse(data)); }
                    catch (e) { resolve({ status: 'unknown', raw: data }); }
                });
            });

            req.on('error', reject);
            req.end();
        });
    }

    async executeWithCallback(query, context, options, onEvent) {
        const response = await this.executeDeepResearch(query, context, options);
        
        if (response.statusCode !== 200) {
            throw new Error(`MiroThinker returned status ${response.statusCode}`);
        }

        const taskId = response.headers['x-task-id'];
        let finalContent = '';
        let toolHistory = [];
        let turns = 0;

        for await (const event of this.streamEvents(response)) {
            const { event: eventType, data } = event;

            switch (eventType) {
                case 'turn_start':
                    turns = data.turn;
                    if (onEvent.turnStart) {
                        await onEvent.turnStart({ turn: data.turn, maxTurns: data.maxTurns });
                    }
                    break;

                case 'tool_call':
                    toolHistory.push({ name: data.tool_name, arguments: data.arguments });
                    if (onEvent.toolCall) {
                        await onEvent.toolCall({ toolName: data.tool_name, arguments: data.arguments });
                    }
                    break;

                case 'tool_result':
                    if (toolHistory.length > 0) {
                        toolHistory[toolHistory.length - 1].result = data.result;
                    }
                    if (onEvent.toolResult) {
                        await onEvent.toolResult({ toolName: data.tool_name, success: data.success, result: data.result });
                    }
                    break;

                case 'research_complete':
                    finalContent = data.content;
                    if (onEvent.complete) {
                        await onEvent.complete({ content: data.content, turns: data.turns });
                    }
                    break;

                case 'error':
                    if (onEvent.error) {
                        await onEvent.error({ error: data.error });
                    }
                    break;

                default:
                    if (onEvent.other) {
                        await onEvent.other({ type: eventType, data });
                    }
            }
        }

        return {
            taskId,
            content: finalContent,
            toolHistory,
            turns
        };
    }
}

function analyzeTaskType(message, config = {}) {
    const deepResearchKeywords = config.deepResearchKeywords || [
        '深度研究', '详细分析', '全面调查', '深入研究',
        '多方面', '综合分析', '系统性', '全面了解',
        'deep research', 'comprehensive analysis', 'thorough investigation'
    ];

    const hasDeepKeywords = deepResearchKeywords.some(kw => 
        message.toLowerCase().includes(kw.toLowerCase())
    );
    
    const longQueryThreshold = config.longQueryThreshold || 200;
    const multipleQuestionThreshold = config.multipleQuestionThreshold || 2;
    
    const isLongQuery = message.length > longQueryThreshold;
    const questionCount = (message.match(/[？?]/g) || []).length;
    const hasMultipleQuestions = questionCount > multipleQuestionThreshold;

    if (hasDeepKeywords || (isLongQuery && hasMultipleQuestions)) {
        return 'deep_research';
    }

    return 'simple_qa';
}

module.exports = { MiroThinkerClient, analyzeTaskType };
