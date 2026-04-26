class ExecutorAdapter {
  constructor(executorConfig, vikingClient) {
    this.executor = executorConfig;
    this.viking = vikingClient;
  }

  async getPrivateMemory() {
    try {
      const privateUri = this.executor.private_memory_path;
      const entries = await this.viking.ls(privateUri);
      
      const memories = entries
        .filter(e => !e.isDir)
        .map(e => ({
          id: e.name,
          uri: e.uri,
          abstract: e.abstract || '',
          category: this._extractCategory(e.uri)
        }));

      console.log(`[ExecutorAdapter] Loaded ${memories.length} private memories for ${this.executor.id}`);
      
      return memories;
    } catch (error) {
      console.error(`[ExecutorAdapter] Failed to load private memories: ${error.message}`);
      return [];
    }
  }

  async savePrivateMemory(memory) {
    try {
      const privateUri = this.executor.private_memory_path;
      const memoryId = `mem_${Date.now()}`;
      const memoryContent = {
        abstract: memory.abstract,
        overview: memory.overview || '',
        content: memory.content,
        category: memory.category || 'agent_case',
        created_at: new Date().toISOString()
      };

      await this.viking.write_file(
        `${privateUri}/${memoryId}.md`,
        memoryContent.content
      );

      console.log(`[ExecutorAdapter] Saved private memory: ${memoryId} for ${this.executor.id}`);
      
      return {
        success: true,
        memoryId,
        uri: `${privateUri}/${memoryId}.md`
      };
    } catch (error) {
      console.error(`[ExecutorAdapter] Failed to save private memory: ${error.message}`);
      throw error;
    }
  }

  async execute(taskBundle) {
    try {
      const privateMemories = await this.getPrivateMemory();
      
      const taskPrompt = taskBundle.generateExecutorPrompt();
      const memoryPrompt = privateMemories.length > 0 
        ? `\n\n【${this.executor.type} 执行器记忆】\n${privateMemories.map(m => `- ${m.abstract}`).join('\n')}`
        : '';

      const fullPrompt = taskPrompt + memoryPrompt;

      console.log(`[ExecutorAdapter] Executing task ${taskBundle.task_id} with ${privateMemories.length} private memories`);

      const result = await this._callExecutor(taskBundle, fullPrompt);

      return {
        success: !result.error,
        result,
        privateMemoriesUsed: privateMemories.length
      };
    } catch (error) {
      console.error(`[ExecutorAdapter] Failed to execute task: ${error.message}`);
      throw error;
    }
  }

  async _callExecutor(taskBundle, prompt) {
    switch (this.executor.type) {
      case 'claude-code':
        return await this._callClaudeCode(taskBundle, prompt);
      case 'codex':
        return await this._callCodex(taskBundle, prompt);
      case 'gemini-cli':
        return await this._callGeminiCLI(taskBundle, prompt);
      default:
        throw new Error(`Unknown executor type: ${this.executor.type}`);
    }
  }

  async _callClaudeCode(taskBundle, prompt) {
    console.log(`[ExecutorAdapter] Calling Claude Code executor for task ${taskBundle.task_id}`);
    
    return {
      executor: 'claude-code',
      task_id: taskBundle.task_id,
      status: 'completed',
      output: 'Claude Code execution result placeholder',
      duration: Math.floor(Math.random() * 1000) + 500
    };
  }

  async _callCodex(taskBundle, prompt) {
    console.log(`[ExecutorAdapter] Calling Codex executor for task ${taskBundle.task_id}`);
    
    return {
      executor: 'codex',
      task_id: taskBundle.task_id,
      status: 'completed',
      output: 'Codex execution result placeholder',
      duration: Math.floor(Math.random() * 1000) + 300
    };
  }

  async _callGeminiCLI(taskBundle, prompt) {
    console.log(`[ExecutorAdapter] Calling Gemini CLI executor for task ${taskBundle.task_id}`);
    
    return {
      executor: 'gemini-cli',
      task_id: taskBundle.task_id,
      status: 'completed',
      output: 'Gemini CLI execution result placeholder',
      duration: Math.floor(Math.random() * 1000) + 400
    };
  }

  _extractCategory(uri) {
    if (uri.includes('/cases/')) return 'agent_case';
    if (uri.includes('/patterns/')) return 'agent_pattern';
    if (uri.includes('/traces/')) return 'agent_trace';
    return 'agent_case';
  }
}

module.exports = ExecutorAdapter;
