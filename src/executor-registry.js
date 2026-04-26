class ExecutorRegistry {
  constructor() {
    this.executors = new Map();
  }

  register(executorConfig) {
    const { id, type, capabilities, private_memory_path } = executorConfig;
    
    if (!id || !type || !capabilities || !Array.isArray(capabilities)) {
      throw new Error('Invalid executor config: id, type, and capabilities are required');
    }

    this.executors.set(id, {
      id,
      type,
      capabilities,
      private_memory_path: private_memory_path || `viking://agents/${type}/private/`,
      registered_at: Date.now()
    });

    console.log(`[ExecutorRegistry] Registered executor: ${id} (${type}) with ${capabilities.length} capabilities`);
  }

  getExecutor(id) {
    return this.executors.get(id) || null;
  }

  getExecutorsByType(type) {
    return Array.from(this.executors.values()).filter(e => e.type === type);
  }

  getExecutorsByCapability(capability) {
    return Array.from(this.executors.values()).filter(e => 
      e.capabilities && e.capabilities.includes(capability)
    );
  }

  getAllExecutors() {
    return Array.from(this.executors.values());
  }

  unregister(id) {
    const removed = this.executors.delete(id);
    if (removed) {
      console.log(`[ExecutorRegistry] Unregistered executor: ${id}`);
    } else {
      console.warn(`[ExecutorRegistry] Executor not found: ${id}`);
    }
  }

  toJSON() {
    return {
      executors: Array.from(this.executors.values()),
      count: this.executors.size
    };
  }
}

module.exports = ExecutorRegistry;
