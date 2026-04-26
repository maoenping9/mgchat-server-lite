const EventEmitter = require('events');

class SubagentExecutor extends EventEmitter {
  constructor(options = {}) {
    super();
    this.agentStateManager = options.agentStateManager;
    this.skillsManager = options.skillsManager;
    this.toolManager = options.toolManager;
    this.gatewayClients = options.gatewayClients;
    this.maxConcurrent = options.maxConcurrent || 3;
    this.taskTimeout = options.taskTimeout || 300000;
    this.activeSubagents = new Map();
    this.taskQueue = [];
    this.running = 0;
  }

  async spawn(parentAgentId, clawId, taskConfig) {
    const task = {
      id: taskConfig.id || `task-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      parentAgentId,
      clawId,
      type: taskConfig.type || 'general',
      name: taskConfig.name || `Subagent Task`,
      description: taskConfig.description || '',
      input: taskConfig.input || {},
      skills: taskConfig.skills || [],
      tools: taskConfig.tools || [],
      priority: taskConfig.priority || 'normal',
      timeout: taskConfig.timeout || this.taskTimeout,
      createdAt: Date.now()
    };

    if (this.running >= this.maxConcurrent) {
      this.taskQueue.push(task);
      this.emit('queued', task);
      return { status: 'queued', taskId: task.id, queuePosition: this.taskQueue.length };
    }

    return this._executeTask(task);
  }

  async _executeTask(task) {
    this.running++;
    const startTime = Date.now();

    let subagent = null;
    if (this.agentStateManager) {
      subagent = this.agentStateManager.createSubagent(
        task.parentAgentId,
        task.clawId,
        {
          id: task.id,
          name: task.name,
          task: task.description,
          type: task.type
        }
      );
    }

    this.activeSubagents.set(task.id, {
      task,
      subagent,
      startTime,
      status: 'running'
    });

    this.emit('started', { taskId: task.id, subagent });

    try {
      if (this.agentStateManager) {
        this.agentStateManager.updateSubagentStatus(
          task.parentAgentId,
          task.clawId,
          task.id,
          'running',
          { startedAt: startTime }
        );
      }

      let result;
      switch (task.type) {
        case 'code_search':
          result = await this._executeCodeSearchTask(task);
          break;
        case 'file_operation':
          result = await this._executeFileOperationTask(task);
          break;
        case 'skill_invocation':
          result = await this._executeSkillTask(task);
          break;
        case 'llm_request':
          result = await this._executeLLMTask(task);
          break;
        case 'parallel':
          result = await this._executeParallelTask(task);
          break;
        default:
          result = await this._executeGenericTask(task);
      }

      const duration = Date.now() - startTime;
      
      if (this.agentStateManager) {
        this.agentStateManager.updateSubagentStatus(
          task.parentAgentId,
          task.clawId,
          task.id,
          'completed',
          { completedAt: Date.now(), result, duration }
        );
      }

      this.activeSubagents.delete(task.id);
      this.running--;

      this.emit('completed', { taskId: task.id, result, duration });

      this._processQueue();

      return {
        status: 'completed',
        taskId: task.id,
        result,
        duration
      };

    } catch (error) {
      const duration = Date.now() - startTime;
      
      if (this.agentStateManager) {
        this.agentStateManager.updateSubagentStatus(
          task.parentAgentId,
          task.clawId,
          task.id,
          'error',
          { error: error.message, failedAt: Date.now(), duration }
        );
      }

      this.activeSubagents.delete(task.id);
      this.running--;

      this.emit('error', { taskId: task.id, error: error.message, duration });

      this._processQueue();

      return {
        status: 'error',
        taskId: task.id,
        error: error.message,
        duration
      };
    }
  }

  async _executeCodeSearchTask(task) {
    const { query, scope, options } = task.input;
    
    if (!this.toolManager?.codeSearchEngine) {
      throw new Error('Code search engine not available');
    }

    const searchResult = await this.toolManager.codeSearchEngine.search(query, {
      scope,
      ...options
    });

    return {
      type: 'code_search',
      query,
      results: searchResult.results,
      total: searchResult.total
    };
  }

  async _executeFileOperationTask(task) {
    const { operation, params } = task.input;
    
    if (!this.toolManager) {
      throw new Error('Tool manager not available');
    }

    const toolId = `file-${operation}`;
    const result = await this.toolManager.execute(toolId, params, {
      source: 'subagent',
      subagentId: task.id,
      clawId: task.clawId
    });

    return {
      type: 'file_operation',
      operation,
      result
    };
  }

  async _executeSkillTask(task) {
    const { skillId, params } = task.input;
    
    if (!this.skillsManager) {
      throw new Error('Skills manager not available');
    }

    const skill = this.skillsManager.getInstalledSkill(skillId);
    if (!skill) {
      throw new Error(`Skill not found: ${skillId}`);
    }

    const result = await this.toolManager.execute(skillId, params, {
      source: 'subagent',
      subagentId: task.id,
      clawId: task.clawId
    });

    return {
      type: 'skill_invocation',
      skillId,
      result
    };
  }

  async _executeLLMTask(task) {
    const { prompt, context, model } = task.input;
    
    const gatewayClient = this.gatewayClients?.get(task.clawId);
    if (!gatewayClient) {
      throw new Error(`Gateway client not found: ${task.clawId}`);
    }

    return new Promise((resolve, reject) => {
      let fullResponse = '';
      
      gatewayClient.request('agent', {
        agentId: task.parentAgentId,
        message: prompt,
        sessionId: `subagent-${task.id}`,
        context
      }).then((result) => {
        resolve({
          type: 'llm_request',
          response: fullResponse || result,
          model
        });
      }).catch(reject);
    });
  }

  async _executeParallelTask(task) {
    const { subtasks } = task.input;
    
    if (!Array.isArray(subtasks) || subtasks.length === 0) {
      throw new Error('Parallel task requires non-empty subtasks array');
    }

    const results = await Promise.allSettled(
      subtasks.map((subtask, index) => 
        this.spawn(task.parentAgentId, task.clawId, {
          ...subtask,
          id: `${task.id}-sub-${index}`
        })
      )
    );

    const successful = results.filter(r => r.status === 'fulfilled').map(r => r.value);
    const failed = results.filter(r => r.status === 'rejected').map(r => r.reason);

    return {
      type: 'parallel',
      total: subtasks.length,
      successful: successful.length,
      failed: failed.length,
      results: successful,
      errors: failed
    };
  }

  async _executeGenericTask(task) {
    const { action, params } = task.input;
    
    if (this.toolManager && action) {
      const result = await this.toolManager.execute(action, params, {
        source: 'subagent',
        subagentId: task.id,
        clawId: task.clawId
      });
      
      return {
        type: 'generic',
        action,
        result
      };
    }

    return {
      type: 'generic',
      status: 'completed',
      message: 'Task completed without specific action'
    };
  }

  _processQueue() {
    if (this.taskQueue.length === 0 || this.running >= this.maxConcurrent) {
      return;
    }

    const nextTask = this.taskQueue.shift();
    this._executeTask(nextTask);
  }

  async getStatus(taskId) {
    const active = this.activeSubagents.get(taskId);
    if (active) {
      return {
        taskId,
        status: active.status,
        duration: Date.now() - active.startTime,
        task: active.task
      };
    }

    const subagent = this.agentStateManager?.subagents.get(taskId);
    if (subagent) {
      return {
        taskId,
        status: subagent.status,
        ...subagent.metadata
      };
    }

    return { taskId, status: 'not_found' };
  }

  async terminate(taskId) {
    const active = this.activeSubagents.get(taskId);
    if (!active) {
      return { success: false, error: 'Task not found or not running' };
    }

    if (this.agentStateManager) {
      this.agentStateManager.updateSubagentStatus(
        active.task.parentAgentId,
        active.task.clawId,
        taskId,
        'terminated',
        { terminatedAt: Date.now() }
      );
    }

    this.activeSubagents.delete(taskId);
    this.running--;

    this.emit('terminated', { taskId });

    this._processQueue();

    return { success: true, taskId };
  }

  async terminateAll() {
    const terminated = [];
    for (const [taskId] of this.activeSubagents) {
      const result = await this.terminate(taskId);
      terminated.push(result);
    }
    return terminated;
  }

  getActiveTasks() {
    return Array.from(this.activeSubagents.entries()).map(([id, data]) => ({
      taskId: id,
      status: data.status,
      duration: Date.now() - data.startTime,
      task: data.task
    }));
  }

  getQueueLength() {
    return this.taskQueue.length;
  }

  getStats() {
    return {
      active: this.activeSubagents.size,
      queued: this.taskQueue.length,
      maxConcurrent: this.maxConcurrent,
      running: this.running
    };
  }

  setMaxConcurrent(max) {
    this.maxConcurrent = Math.max(1, max);
    this._processQueue();
  }
}

module.exports = { SubagentExecutor };
