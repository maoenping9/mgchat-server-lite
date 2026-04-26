class ToolExecutor {
  constructor(toolRegistry, safetyLayer) {
    this.registry = toolRegistry;
    this.safetyLayer = safetyLayer;
    this.executionHistory = [];
    this.maxHistorySize = 100;
  }

  async execute(toolCall, context) {
    const { name, arguments: args } = toolCall;
    
    const startTime = Date.now();
    const execution = {
      tool: name,
      arguments: args,
      startTime,
      endTime: null,
      duration: null,
      result: null,
      error: null,
      status: 'pending'
    };
    
    try {
      execution.status = 'running';
      const result = await this.registry.execute(name, args, context);
      
      execution.result = result;
      execution.status = result.success !== false ? 'completed' : 'failed';
      execution.endTime = Date.now();
      execution.duration = execution.endTime - startTime;
      
      return { success: true, result, execution };
    } catch (error) {
      execution.error = error.message;
      execution.status = 'failed';
      execution.endTime = Date.now();
      execution.duration = execution.endTime - startTime;
      
      return { success: false, error: error.message, execution };
    } finally {
      this._addToHistory(execution);
    }
  }

  async executeMultiple(toolCalls, context, options = {}) {
    const results = [];
    const parallel = options.parallel !== false;
    
    if (parallel) {
      const promises = toolCalls.map(tc => this.execute(tc, context));
      const responses = await Promise.all(promises);
      results.push(...responses);
    } else {
      for (const tc of toolCalls) {
        const result = await this.execute(tc, context);
        results.push(result);
      }
    }
    
    return results;
  }

  _addToHistory(execution) {
    this.executionHistory.push({
      tool: execution.tool,
      status: execution.status,
      startTime: execution.startTime,
      endTime: execution.endTime,
      duration: execution.duration,
      error: execution.error
    });
    
    if (this.executionHistory.length > this.maxHistorySize) {
      this.executionHistory.shift();
    }
  }

  getHistory(limit = 10) {
    return this.executionHistory.slice(-limit);
  }

  getFullHistory() {
    return [...this.executionHistory];
  }

  clearHistory() {
    this.executionHistory = [];
  }

  formatToolResult(result) {
    if (result.success && result.result) {
      if (typeof result.result === 'string') {
        return result.result;
      }
      return JSON.stringify(result.result, null, 2);
    } else {
      return `Error: ${result.error || 'Unknown error'}`;
    }
  }

  formatToolCall(toolCall) {
    const args = toolCall.arguments || {};
    const argsStr = Object.keys(args).length > 0 
      ? JSON.stringify(args, null, 2) 
      : '{}';
    
    return `Tool: ${toolCall.name}\nArguments:\n${argsStr}`;
  }

  getStats() {
    const history = this.executionHistory;
    const completed = history.filter(e => e.status === 'completed').length;
    const failed = history.filter(e => e.status === 'failed').length;
    
    const durations = history
      .filter(e => e.duration)
      .map(e => e.duration);
    
    const avgDuration = durations.length > 0
      ? durations.reduce((a, b) => a + b, 0) / durations.length
      : 0;
    
    return {
      total: history.length,
      completed,
      failed,
      avgDuration: Math.round(avgDuration),
      successRate: history.length > 0 ? (completed / history.length * 100).toFixed(1) : 0
    };
  }

  parseToolCalls(content) {
    const toolCalls = [];
    const regex = /```tool\s*([\s\S]*?)```/g;
    let match;
    
    while ((match = regex.exec(content)) !== null) {
      try {
        const parsed = JSON.parse(match[1]);
        toolCalls.push({
          name: parsed.name || parsed.tool,
          arguments: parsed.arguments || parsed.params || {}
        });
      } catch (e) {
        // 忽略解析错误
      }
    }
    
    // 也尝试解析 XML 格式
    const xmlRegex = /<tool_call\s+name="([^"]+)">([\s\S]*?)<\/tool_call>/g;
    while ((match = xmlRegex.exec(content)) !== null) {
      try {
        const args = match[2].trim() ? JSON.parse(match[2]) : {};
        toolCalls.push({
          name: match[1],
          arguments: args
        });
      } catch (e) {
        // 忽略解析错误
      }
    }
    
    return toolCalls;
  }

  wrapResultForLLM(result, toolName) {
    const formatted = this.formatToolResult(result);
    return `<tool_result name="${toolName}">\n${formatted}\n</tool_result>`;
  }
}

module.exports = { ToolExecutor };
