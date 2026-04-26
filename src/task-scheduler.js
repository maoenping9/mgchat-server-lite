class TaskScheduler {
  constructor(options = {}) {
    this.maxConcurrent = options.maxConcurrent || 5;
    this.activeTasks = new Map();
    this.taskQueue = [];
    this.taskId = 0;
    this.completedTasks = [];
    this.maxCompletedHistory = 100;
  }

  async schedule(task, options = {}) {
    const taskId = ++this.taskId;
    const priority = options.priority || 0;
    
    const taskWrapper = {
      id: taskId,
      task,
      priority,
      status: 'pending',
      createdAt: Date.now(),
      startedAt: null,
      completedAt: null,
      result: null,
      error: null
    };

    if (this.activeTasks.size >= this.maxConcurrent) {
      this.taskQueue.push(taskWrapper);
      this.taskQueue.sort((a, b) => b.priority - a.priority);
      return taskId;
    } else {
      this._executeTask(taskWrapper);
      return taskId;
    }
  }

  async _executeTask(taskWrapper) {
    taskWrapper.status = 'running';
    taskWrapper.startedAt = Date.now();
    this.activeTasks.set(taskWrapper.id, taskWrapper);

    try {
      taskWrapper.result = await taskWrapper.task();
      taskWrapper.status = 'completed';
    } catch (error) {
      taskWrapper.error = error.message || String(error);
      taskWrapper.status = 'failed';
    } finally {
      taskWrapper.completedAt = Date.now();
      this.activeTasks.delete(taskWrapper.id);
      this._addToHistory(taskWrapper);
      this._processQueue();
    }
  }

  _processQueue() {
    if (this.taskQueue.length > 0 && this.activeTasks.size < this.maxConcurrent) {
      const nextTask = this.taskQueue.shift();
      this._executeTask(nextTask);
    }
  }

  _addToHistory(taskWrapper) {
    this.completedTasks.push({
      id: taskWrapper.id,
      status: taskWrapper.status,
      createdAt: taskWrapper.createdAt,
      completedAt: taskWrapper.completedAt,
      duration: taskWrapper.completedAt - taskWrapper.startedAt,
      error: taskWrapper.error
    });
    
    if (this.completedTasks.length > this.maxCompletedHistory) {
      this.completedTasks.shift();
    }
  }

  getStatus(taskId) {
    const active = this.activeTasks.get(taskId);
    if (active) return active;
    
    const queued = this.taskQueue.find(t => t.id === taskId);
    if (queued) return queued;
    
    return this.completedTasks.find(t => t.id === taskId);
  }

  getStats() {
    return {
      active: this.activeTasks.size,
      queued: this.taskQueue.length,
      completed: this.completedTasks.length,
      maxConcurrent: this.maxConcurrent
    };
  }

  cancel(taskId) {
    const queueIndex = this.taskQueue.findIndex(t => t.id === taskId);
    if (queueIndex !== -1) {
      const task = this.taskQueue.splice(queueIndex, 1)[0];
      task.status = 'cancelled';
      return true;
    }
    return false;
  }

  clear() {
    this.taskQueue = [];
    this.completedTasks = [];
  }

  async scheduleAndWait(task, options = {}) {
    const taskId = await this.schedule(task, options);
    
    return new Promise((resolve, reject) => {
      const checkStatus = () => {
        const status = this.getStatus(taskId);
        if (status && (status.status === 'completed' || status.status === 'failed' || status.status === 'cancelled')) {
          if (status.status === 'completed') {
            resolve(status.result);
          } else {
            reject(new Error(status.error || `Task ${status.status}`));
          }
        } else {
          setTimeout(checkStatus, 100);
        }
      };
      checkStatus();
    });
  }
}

module.exports = { TaskScheduler };
