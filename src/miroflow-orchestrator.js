const EventEmitter = require('events');

class MiroFlowOrchestrator extends EventEmitter {
  constructor(config = {}) {
    super();
    this.maxTurns = config.maxTurns || 20;
    this.maxConsecutiveRollbacks = config.maxConsecutiveRollbacks || 5;
    this.usedQueries = new Map();
    this.toolExecutor = config.toolExecutor;
    this.llmClient = config.llmClient;
    this.mcpBridge = config.mcpBridge;
    this.logCallback = config.logCallback || console.log;
    this.keepToolResult = config.keepToolResult || -1;
  }

  log(level, message, meta = {}) {
    this.logCallback(`[${level}] ${message}`, meta);
    this.emit('log', { level, message, meta });
  }

  async runMainAgent(taskDescription, context = {}) {
    const startTime = Date.now();
    let turnCount = 0;
    let consecutiveRollbacks = 0;
    const messageHistory = [{ role: 'user', content: taskDescription }];
    const toolCallLog = [];

    this.log('INFO', `[Orchestrator] Starting main agent`, { task: taskDescription.substring(0, 100) });
    this.emit('workflow_start', { taskDescription });

    while (turnCount < this.maxTurns) {
      turnCount++;
      this.emit('turn_start', { turn: turnCount, maxTurns: this.maxTurns });

      try {
        const response = await this._callLLM(messageHistory, context);
        
        if (this._hasFormatIssues(response)) {
          if (consecutiveRollbacks < this.maxConsecutiveRollbacks) {
            consecutiveRollbacks++;
            this.log('WARN', `[Orchestrator] Format issue, rolling back`, { consecutiveRollbacks });
            continue;
          }
          this.log('ERROR', `[Orchestrator] Max rollbacks exceeded`);
          break;
        }

        consecutiveRollbacks = 0;

        const toolCalls = this._extractToolCalls(response);
        
        if (toolCalls.length === 0) {
          const finalAnswer = this._extractFinalAnswer(response);
          this.log('INFO', `[Orchestrator] Completed in ${turnCount} turns`, { duration: Date.now() - startTime });
          this.emit('workflow_end', { turnCount, duration: Date.now() - startTime, answer: finalAnswer });
          return { success: true, answer: finalAnswer, turns: turnCount, toolCalls: toolCallLog };
        }

        for (const call of toolCalls) {
          if (this._isDuplicateQuery(call)) {
            this.log('WARN', `[Orchestrator] Duplicate query detected`, { tool: call.name });
            consecutiveRollbacks++;
            if (consecutiveRollbacks >= this.maxConsecutiveRollbacks) {
              break;
            }
            continue;
          }

          this.emit('tool_call', { tool: call.name, args: call.arguments });
          
          const result = await this._executeToolCall(call, context);
          toolCallLog.push({ tool: call.name, args: call.arguments, result: result.result?.substring(0, 200) });
          
          this.emit('tool_result', { tool: call.name, result: result.result?.substring(0, 500) });
          
          messageHistory.push({
            role: 'assistant',
            content: null,
            tool_calls: [{ id: call.id, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.arguments) } }]
          });
          
          messageHistory.push({
            role: 'tool',
            tool_call_id: call.id,
            content: result.result || result.error || ''
          });
        }

        if (this.keepToolResult > 0) {
          this._pruneToolResults(messageHistory, this.keepToolResult);
        }

      } catch (error) {
        this.log('ERROR', `[Orchestrator] Error in turn ${turnCount}: ${error.message}`);
        this.emit('error', { turn: turnCount, error });
        
        if (consecutiveRollbacks < this.maxConsecutiveRollbacks) {
          consecutiveRollbacks++;
          continue;
        }
        break;
      }
    }

    const finalAnswer = this._generateFinalAnswer(messageHistory);
    this.emit('workflow_end', { turnCount, duration: Date.now() - startTime, answer: finalAnswer });
    
    return {
      success: turnCount < this.maxTurns,
      answer: finalAnswer,
      turns: turnCount,
      toolCalls: toolCallLog,
      maxTurnsReached: turnCount >= this.maxTurns
    };
  }

  async _callLLM(messages, context) {
    if (!this.llmClient) {
      throw new Error('LLM client not configured');
    }

    const options = {
      messages,
      model: context.model,
      temperature: context.temperature || 0.7,
      max_tokens: context.max_tokens || 4096
    };

    return await this.llmClient.chat(options);
  }

  _hasFormatIssues(response) {
    if (!response || !response.content) return true;
    const content = typeof response.content === 'string' ? response.content : '';
    if (content.includes('<mcp:') && !content.includes('</mcp:')) return true;
    return false;
  }

  _extractToolCalls(response) {
    const calls = [];
    
    if (response.tool_calls) {
      for (const tc of response.tool_calls) {
        calls.push({
          id: tc.id || `call_${Date.now()}`,
          name: tc.function?.name || tc.name,
          arguments: typeof tc.function?.arguments === 'string' 
            ? JSON.parse(tc.function.arguments) 
            : (tc.arguments || tc.function?.arguments || {})
        });
      }
    }

    const content = typeof response.content === 'string' ? response.content : '';
    const mcpPattern = /<mcp:tool_call\s+name="([^"]+)"[^>]*>([\s\S]*?)<\/mcp:tool_call>/g;
    let match;
    while ((match = mcpPattern.exec(content)) !== null) {
      try {
        const args = JSON.parse(match[2].trim());
        calls.push({ id: `mcp_${Date.now()}`, name: match[1], arguments: args });
      } catch (e) {
        calls.push({ id: `mcp_${Date.now()}`, name: match[1], arguments: {} });
      }
    }

    return calls;
  }

  _isDuplicateQuery(call) {
    const queryStr = JSON.stringify(call.arguments);
    const key = `${call.name}:${queryStr}`;
    
    if (this.usedQueries.has(key)) {
      return true;
    }
    
    this.usedQueries.set(key, Date.now());
    return false;
  }

  async _executeToolCall(call, context) {
    if (this.mcpBridge) {
      const serverName = this._getServerName(call.name);
      try {
        return await this.mcpBridge.executeTool(serverName, call.name, call.arguments);
      } catch (e) {
        this.log('WARN', `[Orchestrator] MCP tool failed: ${e.message}`);
      }
    }

    if (this.toolExecutor) {
      try {
        const result = await this.toolExecutor.execute(call.name, call.arguments, context);
        return { result: JSON.stringify(result) };
      } catch (e) {
        return { error: e.message };
      }
    }

    return { error: 'No tool executor available' };
  }

  _getServerName(toolName) {
    const serverMap = {
      'google_search': 'search',
      'search': 'search',
      'scrape': 'jina_scrape_llm_summary',
      'python': 'tool-python'
    };
    return serverMap[toolName] || toolName;
  }

  _pruneToolResults(messages, keepLast) {
    const toolResultIndices = [];
    for (let i = 0; i < messages.length; i++) {
      if (messages[i].role === 'tool') {
        toolResultIndices.push(i);
      }
    }
    
    if (toolResultIndices.length > keepLast) {
      const toRemove = toolResultIndices.slice(0, toolResultIndices.length - keepLast);
      for (let i = toRemove.length - 1; i >= 0; i--) {
        messages.splice(toRemove[i], 1);
        if (toRemove[i] > 0 && messages[toRemove[i] - 1]?.role === 'assistant') {
          messages.splice(toRemove[i] - 1, 1);
        }
      }
    }
  }

  _extractFinalAnswer(response) {
    const content = typeof response.content === 'string' ? response.content : '';
    const boxedPattern = /\\boxed\{([\s\S]*?)\}/;
    const match = content.match(boxedPattern);
    if (match) return match[1];
    return content;
  }

  _generateFinalAnswer(messageHistory) {
    const lastMessage = messageHistory[messageHistory.length - 1];
    if (lastMessage?.role === 'assistant') {
      return this._extractFinalAnswer(lastMessage);
    }
    
    const assistantMessages = messageHistory.filter(m => m.role === 'assistant');
    if (assistantMessages.length > 0) {
      return this._extractFinalAnswer(assistantMessages[assistantMessages.length - 1]);
    }
    
    return '未能生成最终答案';
  }

  reset() {
    this.usedQueries.clear();
  }
}

module.exports = { MiroFlowOrchestrator };
