class ExecutorOrchestrator {
  constructor(options = {}) {
    this.executorRegistry = options.executorRegistry;
    this.projectService = options.projectService;
    this.taskQueue = [];
    this.activeTasks = new Map();
  }

  async dispatchTask(taskBundle) {
    try {
      const executor = this._selectExecutor(taskBundle);
      
      if (!executor) {
        throw new Error(`No suitable executor found for task ${taskBundle.task_id}`);
      }

      console.log(`[ExecutorOrchestrator] Dispatching task ${taskBundle.task_id} to executor ${executor.id} (${executor.type})`);

      const adapter = new (require('./executor-adapter'))(executor, global.openViking);
      const result = await adapter.execute(taskBundle);

      await this._handleResult(taskBundle, result);

      console.log(`[ExecutorOrchestrator] Task ${taskBundle.task_id} completed: ${result.success ? 'success' : 'failed'}`);
      
      return result;
    } catch (error) {
      console.error(`[ExecutorOrchestrator] Failed to dispatch task ${taskBundle.task_id}:`, error);
      throw error;
    }
  }

  _selectExecutor(taskBundle) {
    if (taskBundle.target_executor && taskBundle.target_executor !== 'default') {
      const executor = this.executorRegistry.getExecutor(taskBundle.target_executor);
      if (executor) {
        console.log(`[ExecutorOrchestrator] Using specified executor: ${taskBundle.target_executor}`);
        return executor;
      }
    }

    const requiredSkills = taskBundle.required_skills || [];
    for (const skill of requiredSkills) {
      const executors = this.executorRegistry.getExecutorsByCapability(skill);
      if (executors.length > 0) {
        console.log(`[ExecutorOrchestrator] Selected executor ${executors[0].id} for skill ${skill}`);
        return executors[0];
      }
    }

    const allExecutors = this.executorRegistry.getAllExecutors();
    if (allExecutors.length > 0) {
      console.log(`[ExecutorOrchestrator] Using default executor: ${allExecutors[0].id}`);
      return allExecutors[0];
    }

    return null;
  }

  async _handleResult(taskBundle, result) {
    try {
      await saveTaskExecutionTrace(taskBundle, result);

      if (taskBundle.project_id) {
        await updateProjectProgress(taskBundle, result);
      }

      this.activeTasks.delete(taskBundle.task_id);
    } catch (error) {
      console.error(`[ExecutorOrchestrator] Failed to handle result for task ${taskBundle.task_id}:`, error);
    }
  }

  getActiveTasks() {
    return Array.from(this.activeTasks.values());
  }

  getTaskStatus(taskId) {
    const task = this.activeTasks.get(taskId);
    if (!task) {
      return { status: 'not_found' };
    }

    return {
      task_id: taskId,
      status: 'active',
      executor: task.executor,
      created_at: task.created_at
    };
  }
}

module.exports = ExecutorOrchestrator;
