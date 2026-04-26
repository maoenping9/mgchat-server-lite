class ProjectService {
  constructor(options = {}) {
    this.vikingClient = options.vikingClient;
    this.sessionStateManager = options.sessionStateManager;
    this.projects = new Map();
    this.activeProjects = new Map();
  }

  async createProject(projectName, description = '', metadata = {}) {
    try {
      if (!this.vikingClient) {
        throw new Error('Viking client not initialized');
      }

      const projectUri = await this.vikingClient.createProject(
        projectName,
        description,
        metadata
      );

      const project = {
        id: projectName,
        uri: projectUri,
        description,
        metadata: {
          ...metadata,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        }
      };

      this.projects.set(projectName, project);
      console.log(`[ProjectService] Created project: ${projectName} at ${projectUri}`);
      
      return project;
    } catch (error) {
      console.error(`[ProjectService] Failed to create project ${projectName}:`, error);
      throw error;
    }
  }

  async switchProject(projectId, clawId, agentId) {
    try {
      const project = this.projects.get(projectId);
      if (!project) {
        throw new Error(`Project not found: ${projectId}`);
      }

      const sessionKey = `${clawId}:${agentId}:default`;
      this.activeProjects.set(sessionKey, projectId);

      console.log(`[ProjectService] Switched to project: ${projectId} for ${sessionKey}`);
      
      return project;
    } catch (error) {
      console.error(`[ProjectService] Failed to switch project ${projectId}:`, error);
      throw error;
    }
  }

  async archiveProject(projectId) {
    try {
      const project = this.projects.get(projectId);
      if (!project) {
        throw new Error(`Project not found: ${projectId}`);
      }

      project.metadata.archived = true;
      project.metadata.archivedAt = new Date().toISOString();
      project.metadata.updatedAt = new Date().toISOString();

      await this.vikingClient.write_file(
        `${project.uri}/.metadata.json`,
        JSON.stringify(project.metadata, null, 2)
      );

      console.log(`[ProjectService] Archived project: ${projectId}`);
      
      return project;
    } catch (error) {
      console.error(`[ProjectService] Failed to archive project ${projectId}:`, error);
      throw error;
    }
  }

  async getProject(projectId) {
    try {
      const project = this.projects.get(projectId);
      if (!project) {
        return null;
      }

      const metadata = await this.vikingClient.read_file(
        `${project.uri}/.metadata.json`
      );

      return {
        ...project,
        metadata: JSON.parse(metadata)
      };
    } catch (error) {
      console.error(`[ProjectService] Failed to get project ${projectId}:`, error);
      throw error;
    }
  }

  async listProjects(includeArchived = false) {
    try {
      const projects = Array.from(this.projects.values());
      
      if (!includeArchived) {
        return projects.filter(p => !p.metadata.archived);
      }
      
      return projects;
    } catch (error) {
      console.error('[ProjectService] Failed to list projects:', error);
      throw error;
    }
  }

  getActiveProject(clawId, agentId) {
    const sessionKey = `${clawId}:${agentId}:default`;
    const projectId = this.activeProjects.get(sessionKey);
    
    if (!projectId) {
      return null;
    }
    
    return this.projects.get(projectId);
  }

  async compileProjectContext(projectId, options = {}) {
    try {
      const project = await this.getProject(projectId);
      if (!project) {
        throw new Error(`Project not found: ${projectId}`);
      }

      const context = {
        project: [],
        user: [],
        session: []
      };

      const limit = options.limit || 10;

      try {
        const decisions = await this.vikingClient.ls(`${project.uri}/decisions/`);
        const recentDecisions = decisions
          .filter(e => !e.isDir)
          .slice(0, Math.floor(limit / 4));
        
        context.project.push(...recentDecisions.map(e => ({
          id: e.name,
          uri: e.uri,
          abstract: e.abstract || '',
          category: 'project_decision'
        })));
      } catch (e) {
        console.warn(`[ProjectService] Failed to load decisions: ${e.message}`);
      }

      try {
        const architecture = await this.vikingClient.ls(`${project.uri}/architecture/`);
        const recentArch = architecture
          .filter(e => !e.isDir)
          .slice(0, Math.floor(limit / 4));
        
        context.project.push(...recentArch.map(e => ({
          id: e.name,
          uri: e.uri,
          abstract: e.abstract || '',
          category: 'project_constraint'
        })));
      } catch (e) {
        console.warn(`[ProjectService] Failed to load architecture: ${e.message}`);
      }

      try {
        const progress = await this.vikingClient.ls(`${project.uri}/progress/`);
        const recentProgress = progress
          .filter(e => !e.isDir)
          .slice(0, Math.floor(limit / 4));
        
        context.project.push(...recentProgress.map(e => ({
          id: e.name,
          uri: e.uri,
          abstract: e.abstract || '',
          category: 'project_progress'
        })));
      } catch (e) {
        console.warn(`[ProjectService] Failed to load progress: ${e.message}`);
      }

      try {
        const projectContext = await this.vikingClient.ls(`${project.uri}/context/`);
        const recentContext = projectContext
          .filter(e => !e.isDir)
          .slice(0, Math.floor(limit / 4));
        
        context.project.push(...recentContext.map(e => ({
          id: e.name,
          uri: e.uri,
          abstract: e.abstract || '',
          category: 'project_context'
        })));
      } catch (e) {
        console.warn(`[ProjectService] Failed to load context: ${e.message}`);
      }

      console.log(`[ProjectService] Compiled context for project ${projectId}: ${context.project.length} items`);
      
      return context;
    } catch (error) {
      console.error(`[ProjectService] Failed to compile context for project ${projectId}:`, error);
      throw error;
    }
  }

  async loadProjects() {
    try {
      const projectsUri = 'viking://resources/projects/';
      const entries = await this.vikingClient.ls(projectsUri);
      
      for (const entry of entries) {
        if (entry.isDir && entry.name !== '.index.json') {
          try {
            const metadataContent = await this.vikingClient.read_file(
              `${entry.uri}/.metadata.json`
            );
            const metadata = JSON.parse(metadataContent);
            
            this.projects.set(entry.name, {
              id: entry.name,
              uri: entry.uri,
              description: metadata.description || '',
              metadata: metadata
            });
          } catch (e) {
            console.warn(`[ProjectService] Failed to load project ${entry.name}: ${e.message}`);
          }
        }
      }
      
      console.log(`[ProjectService] Loaded ${this.projects.size} projects`);
    } catch (error) {
      console.error('[ProjectService] Failed to load projects:', error);
    }
  }

  async saveProjectProgress(projectId, progressData) {
    try {
      const project = this.projects.get(projectId);
      if (!project) {
        throw new Error(`Project not found: ${projectId}`);
      }

      const progressUri = `${project.uri}/progress/`;
      const progressId = `${Date.now()}.json`;
      const progressContent = {
        ...progressData,
        timestamp: new Date().toISOString(),
        project_id: projectId
      };

      await this.vikingClient.write_file(
        `${progressUri}${progressId}`,
        JSON.stringify(progressContent, null, 2)
      );

      console.log(`[ProjectService] Saved progress for project ${projectId}: ${progressId}`);
      
      return {
        success: true,
        progressId,
        timestamp: progressContent.timestamp
      };
    } catch (error) {
      console.error(`[ProjectService] Failed to save progress for project ${projectId}:`, error);
      throw error;
    }
  }

  async getProjectProgress(projectId, limit = 10) {
    try {
      const project = this.projects.get(projectId);
      if (!project) {
        throw new Error(`Project not found: ${projectId}`);
      }

      const progressUri = `${project.uri}/progress/`;
      const entries = await this.vikingClient.ls(progressUri);
      
      const progressList = entries
        .filter(e => !e.isDir)
        .map(e => ({
          id: e.name,
          uri: e.uri,
          timestamp: e.lastModified
        }))
        .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
        .slice(0, limit);

      console.log(`[ProjectService] Retrieved ${progressList.length} progress items for project ${projectId}`);
      
      return progressList;
    } catch (error) {
      console.error(`[ProjectService] Failed to get progress for project ${projectId}:`, error);
      throw error;
    }
  }
}

module.exports = ProjectService;
