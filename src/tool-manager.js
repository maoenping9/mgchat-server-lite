const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const glob = require('glob');

class ToolManager {
  constructor(options = {}) {
    this.skillsManager = options.skillsManager;
    this.ragClient = options.ragClient;
    this.codeSearchEngine = options.codeSearchEngine;
    this.tools = new Map();
    this.executionLog = [];
    this.sandboxRoot = options.sandboxRoot || process.cwd();
    this.allowedPaths = options.allowedPaths || [this.sandboxRoot];
    this.forbiddenPaths = options.forbiddenPaths || ['/etc', '/root', '~/.ssh'];
    this.maxFileSize = options.maxFileSize || 10 * 1024 * 1024;
    this._registerDefaultTools();
  }

  _registerDefaultTools() {
    this.registerTool({
      id: 'file-read',
      name: '文件读取',
      type: 'file',
      description: '读取文件内容',
      keywords: ['读取', '文件', 'read', 'file'],
      handler: async (params) => this.executeFileRead(params)
    });

    this.registerTool({
      id: 'file-write',
      name: '文件写入',
      type: 'file',
      description: '写入文件内容',
      keywords: ['写入', '文件', 'write', 'file'],
      handler: async (params) => this.executeFileWrite(params)
    });

    this.registerTool({
      id: 'file-search-replace',
      name: '文件搜索替换',
      type: 'file',
      description: '搜索并替换文件内容',
      keywords: ['搜索', '替换', 'replace', 'search'],
      handler: async (params) => this.executeFileSearchReplace(params)
    });

    this.registerTool({
      id: 'file-glob',
      name: '文件模式匹配',
      type: 'file',
      description: '按模式搜索文件',
      keywords: ['glob', '模式', '搜索', 'pattern'],
      handler: async (params) => this.executeFileGlob(params)
    });

    this.registerTool({
      id: 'file-list',
      name: '目录列表',
      type: 'file',
      description: '列出目录内容',
      keywords: ['列表', '目录', 'list', 'ls', 'dir'],
      handler: async (params) => this.executeFileList(params)
    });

    this.registerTool({
      id: 'file-exists',
      name: '文件存在检查',
      type: 'file',
      description: '检查文件或目录是否存在',
      keywords: ['存在', '检查', 'exists', 'check'],
      handler: async (params) => this.executeFileExists(params)
    });

    this.registerTool({
      id: 'file-mkdir',
      name: '创建目录',
      type: 'file',
      description: '创建目录结构',
      keywords: ['创建', '目录', 'mkdir', 'create'],
      handler: async (params) => this.executeFileMkdir(params)
    });

    this.registerTool({
      id: 'file-delete',
      name: '删除文件',
      type: 'file',
      description: '删除文件或目录',
      keywords: ['删除', 'delete', 'remove', 'rm'],
      handler: async (params) => this.executeFileDelete(params)
    });

    this.registerTool({
      id: 'file-copy',
      name: '复制文件',
      type: 'file',
      description: '复制文件或目录',
      keywords: ['复制', 'copy', 'cp'],
      handler: async (params) => this.executeFileCopy(params)
    });

    this.registerTool({
      id: 'file-move',
      name: '移动文件',
      type: 'file',
      description: '移动或重命名文件',
      keywords: ['移动', '重命名', 'move', 'rename', 'mv'],
      handler: async (params) => this.executeFileMove(params)
    });

    this.registerTool({
      id: 'file-stat',
      name: '文件信息',
      type: 'file',
      description: '获取文件详细信息',
      keywords: ['信息', '状态', 'stat', 'info'],
      handler: async (params) => this.executeFileStat(params)
    });

    this.registerTool({
      id: 'code-search',
      name: '代码搜索',
      type: 'code',
      description: '语义化代码搜索',
      keywords: ['代码', '搜索', 'code', 'search'],
      handler: async (params) => this.executeCodeSearch(params)
    });
  }

  _resolvePath(filePath) {
    if (path.isAbsolute(filePath)) {
      return filePath;
    }
    return path.resolve(this.sandboxRoot, filePath);
  }

  _isPathAllowed(filePath) {
    const resolved = this._resolvePath(filePath);
    
    for (const forbidden of this.forbiddenPaths) {
      if (resolved.startsWith(forbidden) || resolved.includes(forbidden)) {
        return false;
      }
    }
    
    for (const allowed of this.allowedPaths) {
      if (resolved.startsWith(allowed)) {
        return true;
      }
    }
    
    return false;
  }

  _validatePath(filePath, operation = 'access') {
    const resolved = this._resolvePath(filePath);
    
    if (!this._isPathAllowed(resolved)) {
      throw new Error(`Path not allowed for ${operation}: ${filePath}`);
    }
    
    return resolved;
  }

  registerTool(tool) {
    this.tools.set(tool.id, {
      ...tool,
      registeredAt: new Date().toISOString()
    });
    
    if (tool.type === 'cli' && this.skillsManager) {
      this.skillsManager.createTemplate({
        id: tool.id,
        name: tool.name,
        description: tool.description,
        category: 'cli',
        keywords: tool.keywords || [],
        patterns: tool.patterns || [],
        executor: tool.command
      });
    }
    
    return tool;
  }

  registerMCPTool(serverName, toolName, options = {}) {
    const toolId = `mcp:${serverName}:${toolName}`;
    this.tools.set(toolId, {
      id: toolId,
      name: options.description || `${serverName}:${toolName}`,
      type: 'mcp',
      serverName,
      toolName,
      description: options.description || '',
      inputSchema: options.inputSchema || {},
      handler: options.execute,
      registeredAt: new Date().toISOString()
    });
    return toolId;
  }

  getMCPTools() {
    const mcpTools = [];
    for (const [id, tool] of this.tools) {
      if (tool.type === 'mcp') {
        mcpTools.push(tool);
      }
    }
    return mcpTools;
  }

  async execute(toolId, params = {}, context = {}) {
    const tool = this.tools.get(toolId);
    if (!tool) {
      throw new Error('Tool not found: ' + toolId);
    }

    const startTime = Date.now();
    let result;

    try {
      switch (tool.type) {
        case 'cli':
          result = await this.executeCLI(tool.command, params);
          break;
        case 'skill':
          result = await this.executeSkill(toolId, params, context);
          break;
        case 'rag':
          result = await this.executeRAG(params.query, params.mode);
          break;
        case 'mcp':
          if (tool.handler) {
            result = await tool.handler(params);
          } else {
            throw new Error('MCP tool handler not defined: ' + toolId);
          }
          break;
        case 'file':
        case 'code':
          if (tool.handler) {
            result = await tool.handler(params);
          } else {
            throw new Error('Tool handler not defined: ' + toolId);
          }
          break;
        default:
          if (tool.handler) {
            result = await tool.handler(params);
          } else {
            throw new Error('Unknown tool type: ' + tool.type);
          }
      }

      this.executionLog.push({
        toolId,
        type: tool.type,
        source: context.source || 'unknown',
        clawId: context.clawId,
        agentId: context.agentId,
        success: true,
        duration: Date.now() - startTime,
        timestamp: new Date().toISOString()
      });

      return { success: true, result, duration: Date.now() - startTime };

    } catch (error) {
      this.executionLog.push({
        toolId,
        type: tool.type,
        source: context.source || 'unknown',
        clawId: context.clawId,
        agentId: context.agentId,
        success: false,
        error: error.message,
        duration: Date.now() - startTime,
        timestamp: new Date().toISOString()
      });

      throw error;
    }
  }

  async executeBatch(toolCalls, context = {}) {
    const results = [];
    for (const call of toolCalls) {
      try {
        const result = await this.execute(call.tool_id, call.parameters || {}, context);
        results.push(result);
      } catch (error) {
        results.push({
          tool_id: call.tool_id,
          success: false,
          error: error.message
        });
      }
    }
    return results;
  }

  async executeCLI(command, params = {}) {
    return new Promise((resolve, reject) => {
      let cmd = command;
      for (const [key, value] of Object.entries(params)) {
        cmd = cmd.replace(new RegExp('\\$' + key, 'g'), value);
      }

      const proc = spawn('bash', ['-c', cmd], {
        cwd: params.cwd || process.cwd(),
        timeout: 30000
      });

      let stdout = '';
      let stderr = '';

      proc.stdout.on('data', (data) => { stdout += data; });
      proc.stderr.on('data', (data) => { stderr += data; });

      proc.on('close', (code) => {
        if (code === 0) {
          resolve({ stdout: stdout.trim(), stderr: stderr.trim() });
        } else {
          reject(new Error('Command failed (exit ' + code + '): ' + stderr));
        }
      });

      proc.on('error', (err) => {
        reject(new Error('Failed to execute command: ' + err.message));
      });
    });
  }

  async executeSkill(skillId, params, context) {
    const skill = this.skillsManager?.getTemplate(skillId);
    if (!skill) throw new Error('Skill not found: ' + skillId);
    
    if (skill.category === 'cli' && skill.executor) {
      return await this.executeCLI(skill.executor, params);
    }
    
    return { skill, params };
  }

  async executeRAG(query, mode = 'mix') {
    if (!this.ragClient) throw new Error('RAG client not available');
    return await this.ragClient.query(query, mode);
  }

  async executeFileRead(params) {
    const { path: filePath, encoding = 'utf8', startLine, endLine } = params;
    const resolved = this._validatePath(filePath, 'read');
    
    if (!fs.existsSync(resolved)) {
      throw new Error(`File not found: ${filePath}`);
    }
    
    const stat = fs.statSync(resolved);
    if (stat.size > this.maxFileSize) {
      throw new Error(`File too large: ${stat.size} bytes (max: ${this.maxFileSize})`);
    }
    
    let content = fs.readFileSync(resolved, encoding);
    const lines = content.split('\n');
    
    if (startLine !== undefined || endLine !== undefined) {
      const start = Math.max(0, (startLine || 1) - 1);
      const end = endLine !== undefined ? Math.min(lines.length, endLine) : lines.length;
      content = lines.slice(start, end).join('\n');
    }
    
    return {
      path: filePath,
      content,
      totalLines: lines.length,
      returnedLines: startLine !== undefined || endLine !== undefined ? content.split('\n').length : lines.length,
      size: stat.size,
      modified: stat.mtime
    };
  }

  async executeFileWrite(params) {
    const { path: filePath, content, encoding = 'utf8', mode, append = false } = params;
    const resolved = this._validatePath(filePath, 'write');
    
    const dir = path.dirname(resolved);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    
    const flag = append ? 'a' : 'w';
    fs.writeFileSync(resolved, content, { encoding, flag, mode });
    
    const stat = fs.statSync(resolved);
    return {
      path: filePath,
      success: true,
      size: stat.size,
      modified: stat.mtime,
      action: append ? 'appended' : 'written'
    };
  }

  async executeFileSearchReplace(params) {
    const { path: filePath, old_str, new_str, replaceAll = false, encoding = 'utf8' } = params;
    const resolved = this._validatePath(filePath, 'edit');
    
    if (!fs.existsSync(resolved)) {
      throw new Error(`File not found: ${filePath}`);
    }
    
    let content = fs.readFileSync(resolved, encoding);
    const originalContent = content;
    
    if (!content.includes(old_str)) {
      throw new Error(`Search string not found in file: ${old_str.substring(0, 50)}...`);
    }
    
    if (replaceAll) {
      content = content.split(old_str).join(new_str);
    } else {
      const firstIndex = content.indexOf(old_str);
      if (firstIndex === -1) {
        throw new Error(`Search string not found in file`);
      }
      const beforeFirst = content.substring(0, firstIndex);
      const afterFirst = content.substring(firstIndex + old_str.length);
      const occurrencesBefore = beforeFirst.split(old_str).length - 1;
      if (occurrencesBefore > 0 || afterFirst.includes(old_str)) {
        throw new Error(`Multiple occurrences found. Use replaceAll=true to replace all occurrences.`);
      }
      content = beforeFirst + new_str + afterFirst;
    }
    
    fs.writeFileSync(resolved, content, encoding);
    
    const linesBefore = originalContent.split('\n').length;
    const linesAfter = content.split('\n').length;
    
    return {
      path: filePath,
      success: true,
      occurrencesReplaced: replaceAll ? (originalContent.split(old_str).length - 1) : 1,
      linesBefore,
      linesAfter,
      diff: {
        added: linesAfter - linesBefore,
        removed: linesBefore - linesAfter
      }
    };
  }

  async executeFileGlob(params) {
    const { pattern, cwd, ignore } = params;
    const resolvedCwd = cwd ? this._validatePath(cwd, 'glob') : this.sandboxRoot;
    
    return new Promise((resolve, reject) => {
      glob(pattern, {
        cwd: resolvedCwd,
        ignore: ignore || ['node_modules/**', '.git/**', 'dist/**', 'build/**'],
        nodir: false,
        dot: false
      }, (err, files) => {
        if (err) {
          reject(new Error(`Glob failed: ${err.message}`));
          return;
        }
        
        resolve({
          pattern,
          cwd: resolvedCwd,
          files: files.map(f => ({
            path: f,
            absolute: path.resolve(resolvedCwd, f)
          })),
          count: files.length
        });
      });
    });
  }

  async executeFileList(params) {
    const { path: dirPath, recursive = false } = params;
    const resolved = this._validatePath(dirPath, 'list');
    
    if (!fs.existsSync(resolved)) {
      throw new Error(`Directory not found: ${dirPath}`);
    }
    
    const stat = fs.statSync(resolved);
    if (!stat.isDirectory()) {
      throw new Error(`Not a directory: ${dirPath}`);
    }
    
    const items = [];
    
    const listDir = (dir, prefix = '') => {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const itemPath = path.join(dir, entry.name);
        const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
        
        if (!this._isPathAllowed(itemPath)) continue;
        
        try {
          const itemStat = fs.statSync(itemPath);
          items.push({
            name: entry.name,
            path: relativePath,
            type: entry.isDirectory() ? 'directory' : 'file',
            size: entry.isFile() ? itemStat.size : null,
            modified: itemStat.mtime
          });
          
          if (recursive && entry.isDirectory() && !entry.name.startsWith('.')) {
            listDir(itemPath, relativePath);
          }
        } catch (e) {
          // skip inaccessible items
        }
      }
    };
    
    listDir(resolved);
    
    return {
      path: dirPath,
      items,
      count: items.length,
      directories: items.filter(i => i.type === 'directory').length,
      files: items.filter(i => i.type === 'file').length
    };
  }

  async executeFileExists(params) {
    const { path: filePath } = params;
    const resolved = this._resolvePath(filePath);
    
    if (!this._isPathAllowed(resolved)) {
      return { path: filePath, exists: false, allowed: false };
    }
    
    const exists = fs.existsSync(resolved);
    
    if (!exists) {
      return { path: filePath, exists: false, allowed: true };
    }
    
    const stat = fs.statSync(resolved);
    return {
      path: filePath,
      exists: true,
      allowed: true,
      type: stat.isDirectory() ? 'directory' : 'file',
      size: stat.isFile() ? stat.size : null,
      modified: stat.mtime
    };
  }

  async executeFileMkdir(params) {
    const { path: dirPath, recursive = true } = params;
    const resolved = this._validatePath(dirPath, 'mkdir');
    
    if (fs.existsSync(resolved)) {
      const stat = fs.statSync(resolved);
      if (!stat.isDirectory()) {
        throw new Error(`Path exists but is not a directory: ${dirPath}`);
      }
      return { path: dirPath, success: true, created: false, message: 'Directory already exists' };
    }
    
    fs.mkdirSync(resolved, { recursive });
    
    return { path: dirPath, success: true, created: true };
  }

  async executeFileDelete(params) {
    const { path: filePath, recursive = false } = params;
    const resolved = this._validatePath(filePath, 'delete');
    
    if (!fs.existsSync(resolved)) {
      throw new Error(`Path not found: ${filePath}`);
    }
    
    const stat = fs.statSync(resolved);
    
    if (stat.isDirectory()) {
      if (!recursive && fs.readdirSync(resolved).length > 0) {
        throw new Error(`Directory not empty. Use recursive=true to delete non-empty directories.`);
      }
      fs.rmSync(resolved, { recursive, force: true });
    } else {
      fs.unlinkSync(resolved);
    }
    
    return { path: filePath, success: true, type: stat.isDirectory() ? 'directory' : 'file' };
  }

  async executeFileCopy(params) {
    const { source, destination, recursive = true } = params;
    const resolvedSource = this._validatePath(source, 'read');
    const resolvedDest = this._validatePath(destination, 'write');
    
    if (!fs.existsSync(resolvedSource)) {
      throw new Error(`Source not found: ${source}`);
    }
    
    const stat = fs.statSync(resolvedSource);
    
    if (stat.isDirectory()) {
      fs.cpSync(resolvedSource, resolvedDest, { recursive });
    } else {
      const destDir = path.dirname(resolvedDest);
      if (!fs.existsSync(destDir)) {
        fs.mkdirSync(destDir, { recursive: true });
      }
      fs.copyFileSync(resolvedSource, resolvedDest);
    }
    
    return { source, destination, success: true, type: stat.isDirectory() ? 'directory' : 'file' };
  }

  async executeFileMove(params) {
    const { source, destination } = params;
    const resolvedSource = this._validatePath(source, 'read');
    const resolvedDest = this._validatePath(destination, 'write');
    
    if (!fs.existsSync(resolvedSource)) {
      throw new Error(`Source not found: ${source}`);
    }
    
    const destDir = path.dirname(resolvedDest);
    if (!fs.existsSync(destDir)) {
      fs.mkdirSync(destDir, { recursive: true });
    }
    
    fs.renameSync(resolvedSource, resolvedDest);
    
    return { source, destination, success: true };
  }

  async executeFileStat(params) {
    const { path: filePath } = params;
    const resolved = this._validatePath(filePath, 'stat');
    
    if (!fs.existsSync(resolved)) {
      throw new Error(`Path not found: ${filePath}`);
    }
    
    const stat = fs.statSync(resolved);
    
    return {
      path: filePath,
      type: stat.isDirectory() ? 'directory' : 'file',
      size: stat.size,
      created: stat.birthtime,
      modified: stat.mtime,
      accessed: stat.atime,
      mode: stat.mode.toString(8),
      uid: stat.uid,
      gid: stat.gid
    };
  }

  async executeCodeSearch(params) {
    const { query, scope, filePattern, caseSensitive, regex, contextLines, maxResults } = params;
    
    if (!this.codeSearchEngine) {
      throw new Error('Code search engine not available');
    }
    
    return await this.codeSearchEngine.search(query, {
      scope,
      filePattern,
      caseSensitive,
      regex,
      contextLines: contextLines || 3,
      maxResults: maxResults || 50
    });
  }

  listTools() {
    return Array.from(this.tools.values());
  }

  getLogs(limit = 100, filter = {}) {
    let logs = this.executionLog.slice(-limit * 2);
    
    if (filter.source) {
      logs = logs.filter(l => l.source === filter.source);
    }
    if (filter.clawId) {
      logs = logs.filter(l => l.clawId === filter.clawId);
    }
    if (filter.success !== undefined) {
      logs = logs.filter(l => l.success === filter.success);
    }
    
    return logs.slice(-limit);
  }
}

module.exports = { ToolManager };
