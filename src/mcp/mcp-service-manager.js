const MCPToolBridge = require('../mcp-tool-bridge');
const EventEmitter = require('events');
const path = require('path');

class MCPServiceManager extends EventEmitter {
  constructor(options = {}) {
    super();
    this.configManager = options.configManager;
    this.mcpBridge = null;
    this.servers = new Map();
    this.tools = new Map();
    this.logCallback = options.logCallback || console.log;
    this.miroflowPath = options.miroflowPath || process.env.MIROFLOW_PATH || '/mnt/mep/mgchat/MiroThinker';
    this.healthCheckInterval = null;
    this.autoRestart = options.autoRestart !== false;
  }

  log(level, message, meta = {}) {
    this.logCallback(`[${level}] [MCPServiceManager] ${message}`, meta);
    this.emit('log', { level, message, meta });
  }

  async initialize() {
    if (!this.configManager) {
      throw new Error('ConfigManager is required');
    }

    const config = this.configManager.load();
    
    this.mcpBridge = new MCPToolBridge({
      logCallback: this.logCallback.bind(this)
    });

    this.mcpBridge.on('server_stopped', ({ serverName, code }) => {
      this.emit('server_stopped', { serverName, code });
      if (this.autoRestart) {
        this.log('WARN', `服务器 ${serverName} 意外退出，尝试自动重启`);
        this.restartServer(serverName).catch(e => {
          this.log('ERROR', `自动重启 ${serverName} 失败: ${e.message}`);
        });
      }
    });

    this.configManager.on('config_changed', async (newConfig) => {
      this.log('INFO', '配置已更新，重新加载服务');
      await this.reloadServices();
    });

    await this.startEnabledServers();
    
    this._startHealthCheck();
    
    this.log('INFO', 'MCP服务管理器初始化完成');
    return this;
  }

  async startEnabledServers() {
    const enabledServers = this.configManager.getEnabledServers();
    
    for (const [name, config] of Object.entries(enabledServers)) {
      try {
        await this.startServer(name, config);
      } catch (error) {
        this.log('ERROR', `启动服务器 ${name} 失败: ${error.message}`);
      }
    }
  }

  async startServer(name, config = null) {
    if (this.servers.has(name)) {
      this.log('WARN', `服务器 ${name} 已在运行`);
      return this.getServerStatus(name);
    }

    const serverConfig = config || this.configManager.getServer(name);
    if (!serverConfig) {
      throw new Error(`服务器配置未找到: ${name}`);
    }

    this.log('INFO', `正在启动服务器: ${name}`);

    const serverInfo = {
      name,
      config: serverConfig,
      status: 'starting',
      startTime: Date.now(),
      tools: []
    };
    this.servers.set(name, serverInfo);

    try {
      const mcpConfig = this._buildMCPConfig(name, serverConfig);
      const tools = await this.mcpBridge.startServer(name, mcpConfig);
      
      serverInfo.status = 'running';
      serverInfo.tools = tools || [];
      
      for (const tool of (tools || [])) {
        const key = `${name}:${tool.name}`;
        this.tools.set(key, {
          serverName: name,
          toolName: tool.name,
          description: tool.description,
          inputSchema: tool.inputSchema
        });
      }
      
      this.log('INFO', `服务器 ${name} 启动成功, ${serverInfo.tools.length} 个工具`);
      this.emit('server_started', { name, tools: serverInfo.tools });
      
      return this.getServerStatus(name);
    } catch (error) {
      serverInfo.status = 'error';
      serverInfo.error = error.message;
      this.log('ERROR', `启动服务器 ${name} 失败: ${error.message}`);
      throw error;
    }
  }

  _buildMCPConfig(name, config) {
    const modulePath = config.module || name;
    
    const args = ['-m', `miroflow_tools.mcp_servers.${modulePath}`];
    
    const env = {
      ...process.env,
      ...(config.env || {}),
      PYTHONPATH: `${this.miroflowPath}/libs/miroflow-tools/src`
    };

    return {
      module: modulePath,
      args,
      cwd: `${this.miroflowPath}/libs/miroflow-tools`,
      env
    };
  }

  async stopServer(name) {
    const serverInfo = this.servers.get(name);
    if (!serverInfo) {
      this.log('WARN', `服务器 ${name} 未运行`);
      return false;
    }

    this.log('INFO', `正在停止服务器: ${name}`);
    
    try {
      await this.mcpBridge.stopServer(name);
      
      for (const [key, tool] of this.tools) {
        if (tool.serverName === name) {
          this.tools.delete(key);
        }
      }
      
      this.servers.delete(name);
      this.log('INFO', `服务器 ${name} 已停止`);
      this.emit('server_stopped', { name });
      
      return true;
    } catch (error) {
      this.log('ERROR', `停止服务器 ${name} 失败: ${error.message}`);
      throw error;
    }
  }

  async restartServer(name) {
    this.log('INFO', `正在重启服务器: ${name}`);
    
    try {
      if (this.servers.has(name)) {
        await this.stopServer(name);
        await new Promise(r => setTimeout(r, 1000));
      }
      
      return await this.startServer(name);
    } catch (error) {
      this.log('ERROR', `重启服务器 ${name} 失败: ${error.message}`);
      throw error;
    }
  }

  async executeTool(serverName, toolName, args) {
    if (!this.servers.has(serverName)) {
      throw new Error(`服务器 ${serverName} 未运行`);
    }

    this.log('INFO', `执行工具: ${serverName}.${toolName}`);
    
    try {
      const result = await this.mcpBridge.executeTool(serverName, toolName, args);
      this.emit('tool_executed', { serverName, toolName, args, result });
      return result;
    } catch (error) {
      this.log('ERROR', `执行工具失败: ${serverName}.${toolName} - ${error.message}`);
      throw error;
    }
  }

  getServerStatus(name) {
    const serverInfo = this.servers.get(name);
    if (!serverInfo) {
      return {
        name,
        status: 'stopped',
        running: false
      };
    }

    return {
      name,
      status: serverInfo.status,
      running: serverInfo.status === 'running',
      startTime: serverInfo.startTime,
      uptime: Date.now() - serverInfo.startTime,
      toolCount: serverInfo.tools.length,
      tools: serverInfo.tools.map(t => t.name),
      error: serverInfo.error
    };
  }

  getAllServerStatuses() {
    const statuses = {};
    const allConfigs = this.configManager.getAllServers();
    
    for (const name of Object.keys(allConfigs)) {
      statuses[name] = this.getServerStatus(name);
    }
    
    return statuses;
  }

  getTool(key) {
    return this.tools.get(key);
  }

  getAllTools() {
    return Array.from(this.tools.values());
  }

  getToolsByServer(serverName) {
    return Array.from(this.tools.values()).filter(t => t.serverName === serverName);
  }

  getToolDefinitions() {
    return this.mcpBridge.getToolDefinitions();
  }

  _startHealthCheck() {
    this.healthCheckInterval = setInterval(() => {
      for (const [name, info] of this.servers) {
        if (info.status === 'running') {
          const uptime = Date.now() - info.startTime;
          this.emit('health_check', { name, uptime, toolCount: info.tools.length });
        }
      }
    }, 60000);
  }

  _stopHealthCheck() {
    if (this.healthCheckInterval) {
      clearInterval(this.healthCheckInterval);
      this.healthCheckInterval = null;
    }
  }

  async reloadServices() {
    this.log('INFO', '重新加载所有服务');
    
    const currentServers = new Set(this.servers.keys());
    const newConfig = this.configManager.getEnabledServers();
    const newServers = new Set(Object.keys(newConfig));
    
    for (const name of currentServers) {
      if (!newServers.has(name)) {
        await this.stopServer(name);
      }
    }
    
    for (const [name, config] of Object.entries(newConfig)) {
      if (!currentServers.has(name)) {
        await this.startServer(name, config);
      }
    }
  }

  async shutdown() {
    this.log('INFO', '正在关闭所有MCP服务');
    
    this._stopHealthCheck();
    
    if (this.mcpBridge) {
      await this.mcpBridge.stopAll();
    }
    
    this.servers.clear();
    this.tools.clear();
    
    this.log('INFO', '所有MCP服务已关闭');
  }

  getStatus() {
    return {
      servers: this.getAllServerStatuses(),
      toolCount: this.tools.size,
      miroflowPath: this.miroflowPath
    };
  }
}

module.exports = { MCPServiceManager };
