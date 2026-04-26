class TaskBundle {
  constructor(options = {}) {
    this.task_id = options.task_id || this._generateTaskId();
    this.project_id = options.project_id || null;
    this.project_context = options.project_context || [];
    this.user_context = options.user_context || [];
    this.required_skills = options.required_skills || [];
    this.target_executor = options.target_executor || 'default';
    this.priority = options.priority || 0;
    this.dependencies = options.dependencies || [];
    this.input_context = options.input_context || {};
    this.output_schema = options.output_schema || {};
    this.session_id = options.session_id || null;
    this.clawId = options.clawId || null;
    this.agentId = options.agentId || null;
    this.created_at = Date.now();
  }

  _generateTaskId() {
    return `task_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  async compileContext(vikingClient, projectService) {
    try {
      const context = {
        project: [],
        user: [],
        session: []
      };

      if (this.project_id) {
        try {
          const projectContext = await projectService.compileProjectContext(this.project_id, { limit: 10 });
          context.project = projectContext.project.map(m => m.uri);
          console.log(`[TaskBundle] Compiled ${context.project.length} project context items`);
        } catch (e) {
          console.warn(`[TaskBundle] Failed to compile project context: ${e.message}`);
        }
      }

      if (this.user_context.length > 0) {
        context.user = this.user_context;
        console.log(`[TaskBundle] Using ${context.user.length} user context items`);
      }

      if (this.session_id) {
        try {
          const messages = await vikingClient._getSessionMessages(this.session_id);
          context.session = messages.slice(-5).map(m => ({
            role: m.role,
            content: m.content,
            timestamp: m.timestamp
          }));
          console.log(`[TaskBundle] Compiled ${context.session.length} session messages`);
        } catch (e) {
          console.warn(`[TaskBundle] Failed to compile session context: ${e.message}`);
        }
      }

      this.compiled_context = context;
      
      return context;
    } catch (error) {
      console.error('[TaskBundle] Failed to compile context:', error);
      throw error;
    }
  }

  generateExecutorPrompt() {
    const parts = [];

    if (this.project_context.length > 0) {
      parts.push(`【项目背景】\n${this.project_context.map(uri => `- ${uri}`).join('\n')}`);
    }

    if (this.user_context.length > 0) {
      parts.push(`【用户记忆】\n${this.user_context.map(uri => `- ${uri}`).join('\n')}`);
    }

    if (this.required_skills.length > 0) {
      parts.push(`【所需技能】\n${this.required_skills.join(', ')}`);
    }

    if (this.input_context.task_description) {
      parts.push(`【任务描述】\n${this.input_context.task_description}`);
    }

    if (parts.length === 0) {
      return '';
    }

    return `\n\n【任务上下文】\n${parts.join('\n\n')}\n\n请基于以上上下文执行任务。`;
  }

  toJSON() {
    return {
      task_id: this.task_id,
      project_id: this.project_id,
      project_context: this.project_context,
      user_context: this.user_context,
      required_skills: this.required_skills,
      target_executor: this.target_executor,
      priority: this.priority,
      dependencies: this.dependencies,
      input_context: this.input_context,
      output_schema: this.output_schema,
      session_id: this.session_id,
      clawId: this.clawId,
      agentId: this.agentId,
      created_at: this.created_at
    };
  }

  static fromJSON(json) {
    return new TaskBundle(json);
  }
}

module.exports = TaskBundle;
