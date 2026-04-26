class TaskCompiler {
  constructor(options = {}) {
    this.vikingClient = options.vikingClient;
    this.projectService = options.projectService;
  }

  async compile(taskDescription, options = {}) {
    try {
      const analysis = await this._analyzeTask(taskDescription);
      
      const relevantMemories = await this._selectRelevantMemories(analysis);
      
      const bundle = new (require('./task-bundle').TaskBundle)({
        task_id: analysis.task_id,
        project_id: options.project_id || null,
        project_context: relevantMemories.project,
        user_context: relevantMemories.user,
        required_skills: analysis.required_skills,
        target_executor: analysis.suggested_executor,
        priority: analysis.priority,
        input_context: {
          task_description: taskDescription,
          analysis: analysis
        },
        session_id: options.session_id || null,
        clawId: options.clawId || null,
        agentId: options.agentId || null
      });

      console.log(`[TaskCompiler] Compiled task ${bundle.task_id} for executor ${bundle.target_executor}`);
      
      return bundle;
    } catch (error) {
      console.error('[TaskCompiler] Failed to compile task:', error);
      throw error;
    }
  }

  async _analyzeTask(taskDescription) {
    try {
      const taskLower = taskDescription.toLowerCase();
      
      let task_type = 'other';
      let required_skills = [];
      let suggested_executor = 'default';
      let priority = 5;
      let complexity = 'medium';

      if (taskLower.includes('代码') || taskLower.includes('实现') || taskLower.includes('开发') || taskLower.includes('写')) {
        task_type = 'coding';
        required_skills = ['coding', 'javascript', 'nodejs'];
        suggested_executor = 'claude-code';
        priority = 8;
        complexity = 'medium';
      } else if (taskLower.includes('修复') || taskLower.includes('调试') || taskLower.includes('bug')) {
        task_type = 'debugging';
        required_skills = ['debugging', 'testing'];
        suggested_executor = 'claude-code';
        priority = 9;
        complexity = 'medium';
      } else if (taskLower.includes('重构') || taskLower.includes('优化') || taskLower.includes('改进')) {
        task_type = 'refactoring';
        required_skills = ['refactoring', 'code-analysis'];
        suggested_executor = 'claude-code';
        priority = 6;
        complexity = 'high';
      } else if (taskLower.includes('文档') || taskLower.includes('说明') || taskLower.includes('注释')) {
        task_type = 'documentation';
        required_skills = ['documentation', 'writing'];
        suggested_executor = 'gemini-cli';
        priority = 4;
        complexity = 'low';
      } else if (taskLower.includes('测试') || taskLower.includes('验证')) {
        task_type = 'testing';
        required_skills = ['testing', 'quality-assurance'];
        suggested_executor = 'codex';
        priority = 7;
        complexity = 'medium';
      }

      const task_id = `task_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

      console.log(`[TaskCompiler] Analyzed task: ${task_type}, executor: ${suggested_executor}, priority: ${priority}`);
      
      return {
        task_id,
        task_type,
        required_skills,
        suggested_executor,
        priority,
        complexity
      };
    } catch (error) {
      console.error('[TaskCompiler] Failed to analyze task:', error);
      throw error;
    }
  }

  async _selectRelevantMemories(analysis) {
    try {
      const memories = {
        project: [],
        user: []
      };

      if (analysis.task_type === 'coding') {
        try {
          const projectUri = 'viking://resources/projects/';
          const entries = await this.vikingClient.ls(projectUri);
          
          for (const entry of entries) {
            if (entry.isDir && entry.name !== '.index.json') {
              try {
                const archUri = `${entry.uri}/architecture/`;
                const archEntries = await this.vikingClient.ls(archUri);
                const recentArch = archEntries
                  .filter(e => !e.isDir)
                  .slice(0, 3);
                
                memories.project.push(...recentArch.map(e => e.uri));
              } catch (e) {
                console.warn(`[TaskCompiler] Failed to load architecture for ${entry.name}: ${e.message}`);
              }
            }
          }
        } catch (e) {
          console.warn(`[TaskCompiler] Failed to load project memories: ${e.message}`);
        }
      }

      if (analysis.task_type === 'debugging') {
        try {
          const projectUri = 'viking://resources/projects/';
          const entries = await this.vikingClient.ls(projectUri);
          
          for (const entry of entries) {
            if (entry.isDir && entry.name !== '.index.json') {
              try {
                const progressUri = `${entry.uri}/progress/`;
                const progressEntries = await this.vikingClient.ls(progressUri);
                const recentProgress = progressEntries
                  .filter(e => !e.isDir)
                  .slice(0, 3);
                
                memories.project.push(...recentProgress.map(e => e.uri));
              } catch (e) {
                console.warn(`[TaskCompiler] Failed to load progress for ${entry.name}: ${e.message}`);
              }
            }
          }
        } catch (e) {
          console.warn(`[TaskCompiler] Failed to load project memories: ${e.message}`);
        }
      }

      console.log(`[TaskCompiler] Selected ${memories.project.length} project memories, ${memories.user.length} user memories`);
      
      return memories;
    } catch (error) {
      console.error('[TaskCompiler] Failed to select relevant memories:', error);
      throw error;
    }
  }
}

module.exports = TaskCompiler;
