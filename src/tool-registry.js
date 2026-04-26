const fs = require('fs').promises;
const path = require('path');
const { spawn } = require('child_process');

class ToolRegistry {
  constructor(skillsManager, safetyLayer, options = {}) {
    this.skillsManager = skillsManager;
    this.safetyLayer = safetyLayer;
    this.tools = new Map();
    this.ragClient = null;
    this.memoryClient = null;
    
    this.allowedPaths = options.allowedPaths || [
      process.cwd(),
      '/tmp',
      process.env.HOME || '/root'
    ];
    
    this.shellTimeout = options.shellTimeout || 30000;
    this.maxFileSize = options.maxFileSize || 10 * 1024 * 1024; // 10MB
    
    this._registerBuiltInTools();
  }

  _registerBuiltInTools() {
    this.register('file_read', {
      description: '读取文件内容',
      parameters: { path: 'string' },
      handler: async (params) => this._fileRead(params.path)
    });
    
    this.register('file_write', {
      description: '写入文件内容',
      parameters: { path: 'string', content: 'string' },
      handler: async (params) => this._fileWrite(params.path, params.content)
    });
    
    this.register('file_list', {
      description: '列出目录内容',
      parameters: { path: 'string' },
      handler: async (params) => this._fileList(params.path)
    });
    
    this.register('file_delete', {
      description: '删除文件',
      parameters: { path: 'string' },
      handler: async (params) => this._fileDelete(params.path)
    });
    
    this.register('file_exists', {
      description: '检查文件是否存在',
      parameters: { path: 'string' },
      handler: async (params) => this._fileExists(params.path)
    });
    
    this.register('file_mkdir', {
      description: '创建目录',
      parameters: { path: 'string' },
      handler: async (params) => this._fileMkdir(params.path)
    });
    
    this.register('shell_exec', {
      description: '执行 shell 命令',
      parameters: { command: 'string', timeout: 'number?' },
      handler: async (params) => this._shellExec(params.command, params.timeout)
    });
    
    this.register('http_request', {
      description: '发送 HTTP 请求',
      parameters: { 
        url: 'string', 
        method: 'string?', 
        headers: 'object?', 
        body: 'string?',
        timeout: 'number?'
      },
      handler: async (params) => this._httpRequest(params)
    });
    
    this.register('rag_query', {
      description: '查询知识库',
      parameters: { query: 'string', topK: 'number?' },
      handler: async (params) => this._ragQuery(params.query, params.topK)
    });
    
    this.register('memory_save', {
      description: '保存记忆',
      parameters: { content: 'string', type: 'string?', metadata: 'object?' },
      handler: async (params) => this._memorySave(params.content, params.type, params.metadata)
    });
    
    this.register('memory_recall', {
      description: '召回记忆',
      parameters: { query: 'string', limit: 'number?' },
      handler: async (params) => this._memoryRecall(params.query, params.limit)
    });
    
    this.register('skill_execute', {
      description: '执行技能',
      parameters: { skillId: 'string', params: 'object?' },
      handler: async (params) => this._skillExecute(params.skillId, params.params)
    });
  }

  register(name, tool) {
    this.tools.set(name, {
      name,
      description: tool.description,
      parameters: tool.parameters,
      handler: tool.handler
    });
  }

  getTool(name) {
    return this.tools.get(name);
  }

  hasTool(name) {
    return this.tools.has(name);
  }

  listTools() {
    return Array.from(this.tools.entries()).map(([name, tool]) => ({
      name,
      description: tool.description,
      parameters: tool.parameters
    }));
  }

  async execute(name, params, context) {
    const tool = this.tools.get(name);
    if (!tool) {
      throw new Error(`Tool not found: ${name}`);
    }
    
    if (this.safetyLayer) {
      const validation = this.safetyLayer.validateInput(JSON.stringify(params));
      if (!validation.safe) {
        throw new Error(`Tool parameters validation failed`);
      }
    }
    
    return tool.handler(params, context);
  }

  _resolvePath(filePath) {
    const resolved = path.resolve(filePath);
    const isAllowed = this.allowedPaths.some(p => resolved.startsWith(p));
    if (!isAllowed) {
      throw new Error(`Path not allowed: ${filePath}`);
    }
    return resolved;
  }

  async _fileRead(filePath) {
    const resolvedPath = this._resolvePath(filePath);
    
    try {
      const stats = await fs.stat(resolvedPath);
      if (stats.size > this.maxFileSize) {
        throw new Error(`File too large: ${stats.size} bytes (max: ${this.maxFileSize})`);
      }
      
      const content = await fs.readFile(resolvedPath, 'utf8');
      return { success: true, content, path: resolvedPath, size: stats.size };
    } catch (error) {
      return { success: false, error: error.message, path: resolvedPath };
    }
  }

  async _fileWrite(filePath, content) {
    const resolvedPath = this._resolvePath(filePath);
    
    try {
      await fs.writeFile(resolvedPath, content, 'utf8');
      return { success: true, path: resolvedPath, size: content.length };
    } catch (error) {
      return { success: false, error: error.message, path: resolvedPath };
    }
  }

  async _fileList(dirPath) {
    const resolvedPath = this._resolvePath(dirPath);
    
    try {
      const entries = await fs.readdir(resolvedPath, { withFileTypes: true });
      const items = entries.map(e => ({
        name: e.name,
        type: e.isDirectory() ? 'directory' : 'file',
        isDirectory: e.isDirectory(),
        isFile: e.isFile()
      }));
      
      return { success: true, items, path: resolvedPath, count: items.length };
    } catch (error) {
      return { success: false, error: error.message, path: resolvedPath };
    }
  }

  async _fileDelete(filePath) {
    const resolvedPath = this._resolvePath(filePath);
    
    try {
      await fs.unlink(resolvedPath);
      return { success: true, path: resolvedPath };
    } catch (error) {
      return { success: false, error: error.message, path: resolvedPath };
    }
  }

  async _fileExists(filePath) {
    const resolvedPath = this._resolvePath(filePath);
    
    try {
      await fs.access(resolvedPath);
      return { success: true, exists: true, path: resolvedPath };
    } catch {
      return { success: true, exists: false, path: resolvedPath };
    }
  }

  async _fileMkdir(dirPath) {
    const resolvedPath = this._resolvePath(dirPath);
    
    try {
      await fs.mkdir(resolvedPath, { recursive: true });
      return { success: true, path: resolvedPath };
    } catch (error) {
      return { success: false, error: error.message, path: resolvedPath };
    }
  }

  async _shellExec(command, timeout = this.shellTimeout) {
    return new Promise((resolve) => {
      const proc = spawn('sh', ['-c', command], {
        timeout,
        maxBuffer: 1024 * 1024,
        cwd: process.cwd()
      });
      
      let stdout = '';
      let stderr = '';
      
      proc.stdout.on('data', (data) => { stdout += data; });
      proc.stderr.on('data', (data) => { stderr += data; });
      
      proc.on('close', (code) => {
        resolve({
          success: code === 0,
          exitCode: code,
          stdout: stdout.slice(-10000),
          stderr: stderr.slice(-10000),
          command
        });
      });
      
      proc.on('error', (error) => {
        resolve({
          success: false,
          error: error.message,
          command
        });
      });
    });
  }

  async _httpRequest(params) {
    const { url, method = 'GET', headers = {}, body, timeout = 30000 } = params;
    
    if (this.safetyLayer && !this.safetyLayer.validateEndpoint(url)) {
      return { success: false, error: `Endpoint not allowed: ${url}` };
    }
    
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), timeout);
      
      const response = await fetch(url, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal
      });
      
      clearTimeout(timeoutId);
      
      const content = await response.text();
      
      return {
        success: response.ok,
        status: response.status,
        statusText: response.statusText,
        headers: Object.fromEntries(response.headers),
        content: content.slice(-10000)
      };
    } catch (error) {
      return { success: false, error: error.message, url };
    }
  }

  async _ragQuery(query, topK = 5) {
    if (!this.ragClient) {
      return { success: false, error: 'RAG client not available' };
    }
    
    try {
      const results = await this.ragClient.query(query, { topK });
      return { success: true, results, query };
    } catch (error) {
      return { success: false, error: error.message, query };
    }
  }

  async _memorySave(content, type = 'note', metadata = {}) {
    if (!this.memoryClient) {
      return { success: false, error: 'Memory client not available' };
    }
    
    try {
      const id = await this.memoryClient.save({ content, type, metadata });
      return { success: true, id, type };
    } catch (error) {
      return { success: false, error: error.message };
    }
  }

  async _memoryRecall(query, limit = 10) {
    if (!this.memoryClient) {
      return { success: false, error: 'Memory client not available' };
    }
    
    try {
      const results = await this.memoryClient.search(query, { limit });
      return { success: true, results, query };
    } catch (error) {
      return { success: false, error: error.message, query };
    }
  }

  async _skillExecute(skillId, params = {}) {
    if (!this.skillsManager) {
      return { success: false, error: 'Skills manager not available' };
    }
    
    try {
      const result = await this.skillsManager.execute(skillId, params);
      return { success: true, result, skillId };
    } catch (error) {
      return { success: false, error: error.message, skillId };
    }
  }

  setRagClient(client) {
    this.ragClient = client;
  }

  setMemoryClient(client) {
    this.memoryClient = client;
  }

  addAllowedPath(pathToAdd) {
    const resolved = path.resolve(pathToAdd);
    if (!this.allowedPaths.includes(resolved)) {
      this.allowedPaths.push(resolved);
    }
  }

  removeAllowedPath(pathToRemove) {
    const resolved = path.resolve(pathToRemove);
    this.allowedPaths = this.allowedPaths.filter(p => p !== resolved);
  }
}

module.exports = { ToolRegistry };
