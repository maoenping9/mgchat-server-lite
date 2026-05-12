const { spawn } = require('child_process');
const path = require('path');
const EventEmitter = require('events');

class MCPToolBridge extends EventEmitter {
  constructor(config = {}) {
    super();
    this.servers = new Map();
    this.tools = new Map();
    this.config = config;
    this.toolBlacklist = config.toolBlacklist || new Set();
    this.logCallback = config.logCallback || console.log;
  }

  log(level, message, meta = {}) {
    this.logCallback(`[${level}] ${message}`, meta);
    this.emit('log', { level, message, meta });
  }

  async startServer(serverName, serverConfig) {
    if (this.servers.has(serverName)) {
      this.log('INFO', `[MCP] Server ${serverName} already running`);
      return this.getServerTools(serverName);
    }

    const miroflowPath = process.env.MIROFLOW_PATH || '/mnt/mep/mgchat/MiroThinker';
    const modulePath = serverConfig.module || serverName;
    
    const args = serverConfig.args || ['-m', `miroflow_tools.mcp_servers.${modulePath}`];
    
    const env = {
      ...process.env,
      ...serverConfig.env,
      PYTHONPATH: `${miroflowPath}/libs/miroflow-tools/src`
    };

    this.log('INFO', `[MCP] Starting server: ${serverName}`);

    const pythonPath = process.env.PYTHON_PATH || '/home/maoenping/.miniconda/envs/openwebui/bin/python3';
    const proc = spawn(pythonPath, args, {
      cwd: serverConfig.cwd || `${miroflowPath}/libs/miroflow-tools`,
      env,
      stdio: ['pipe', 'pipe', 'pipe']
    });

    const server = {
      name: serverName,
      process: proc,
      tools: [],
      requestId: 0,
      pendingRequests: new Map(),
      buffer: ''
    };

    proc.stdout.on('data', (data) => this._handleResponse(server, data));
    proc.stderr.on('data', (data) => {
      const msg = data.toString().trim();
      if (msg && !msg.includes('INFO:')) {
        this.log('WARN', `[MCP:${serverName}] ${msg}`);
      }
    });
    proc.on('close', (code) => {
      this.log('INFO', `[MCP] Server ${serverName} exited with code ${code}`);
      this.servers.delete(serverName);
      this.emit('server_stopped', { serverName, code });
    });

    this.servers.set(serverName, server);
    await this._initializeServer(server);
    return server.tools;
  }

  async _initializeServer(server) {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Init timeout')), 30000);
      this.once(`tools_ready:${server.name}`, (tools) => {
        clearTimeout(timeout);
        resolve(tools);
      });
      this._sendRequest(server, 'initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'mgchat-server-lite', version: '1.0.0' }
      }).then(() => {
        return this._sendRequest(server, 'tools/list', {});
      }).catch(reject);
    });
  }

  _handleResponse(server, data) {
    server.buffer += data.toString();
    const lines = server.buffer.split('\n');
    server.buffer = lines.pop() || '';
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const response = JSON.parse(line);
        this._processResponse(server, response);
      } catch (e) {}
    }
  }

  _processResponse(server, response) {
    if (response.method === 'tools/list' || (response.result && response.result.tools)) {
      const tools = response.result?.tools || [];
      server.tools = tools;
      for (const tool of tools) {
        const key = `${server.name}:${tool.name}`;
        if (!this.toolBlacklist.has(key)) {
          this.tools.set(key, {
            serverName: server.name,
            toolName: tool.name,
            description: tool.description,
            inputSchema: tool.inputSchema
          });
        }
      }
      this.log('INFO', `[MCP] Server ${server.name} loaded ${tools.length} tools`);
      this.emit(`tools_ready:${server.name}`, tools);
      return;
    }
    const pending = server.pendingRequests.get(response.id);
    if (pending) {
      server.pendingRequests.delete(response.id);
      response.error ? pending.reject(new Error(response.error.message)) : pending.resolve(response.result);
    }
  }

  async _sendRequest(server, method, params) {
    return new Promise((resolve, reject) => {
      const id = `${server.name}_${++server.requestId}`;
      server.pendingRequests.set(id, { resolve, reject });
      server.process.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
      setTimeout(() => {
        if (server.pendingRequests.has(id)) {
          server.pendingRequests.delete(id);
          reject(new Error('Timeout'));
        }
      }, 60000);
    });
  }

  async executeTool(serverName, toolName, args) {
    const server = this.servers.get(serverName);
    if (!server) throw new Error(`Server '${serverName}' not found`);
    args = this._fixArguments(toolName, args);
    this.log('INFO', `[MCP] Executing ${toolName} on ${serverName}`);
    const result = await this._sendRequest(server, 'tools/call', { name: toolName, arguments: args });
    return this._postProcessResult(toolName, result);
  }

  _fixArguments(toolName, args) {
    const fixes = {
      'google_search': { 'query': 'q' },
      'scrape': { 'url': 'link' },
      'search': { 'query': 'q' }
    };
    const fixMap = fixes[toolName];
    if (fixMap && args) {
      const fixed = { ...args };
      for (const [w, c] of Object.entries(fixMap)) {
        if (fixed[w] !== undefined && fixed[c] === undefined) {
          fixed[c] = fixed[w];
          delete fixed[w];
        }
      }
      return fixed;
    }
    return args;
  }

  _postProcessResult(toolName, result) {
    let content = '';
    if (result?.content) {
      if (Array.isArray(result.content)) {
        for (const item of result.content) {
          if (item.type === 'text') content += item.text || '';
        }
      } else if (typeof result.content === 'string') {
        content = result.content;
      }
    } else if (typeof result === 'string') {
      content = result;
    } else {
      content = JSON.stringify(result, null, 2);
    }
    if (content.length > 100000) content = content.substring(0, 100000) + '\n...[truncated]';
    return { result: content, raw: result };
  }

  getServerTools(serverName) {
    return Array.from(this.tools.values()).filter(t => t.serverName === serverName);
  }

  getAllTools() {
    return Array.from(this.tools.values());
  }

  getToolDefinitions() {
    const serverMap = new Map();
    for (const tool of this.tools.values()) {
      if (!serverMap.has(tool.serverName)) {
        serverMap.set(tool.serverName, { name: tool.serverName, tools: [] });
      }
      serverMap.get(tool.serverName).tools.push({
        name: tool.toolName,
        description: tool.description,
        schema: tool.inputSchema
      });
    }
    return Array.from(serverMap.values());
  }

  async stopServer(serverName) {
    const server = this.servers.get(serverName);
    if (server) {
      server.process.kill('SIGTERM');
      this.servers.delete(serverName);
      for (const [key, tool] of this.tools) {
        if (tool.serverName === serverName) this.tools.delete(key);
      }
      this.log('INFO', `[MCP] Server ${serverName} stopped`);
    }
  }

  async stopAll() {
    for (const name of this.servers.keys()) await this.stopServer(name);
  }

  getStatus() {
    return {
      servers: Array.from(this.servers.keys()),
      toolCount: this.tools.size,
      tools: this.getAllTools().map(t => `${t.serverName}:${t.toolName}`)
    };
  }
}

module.exports = MCPToolBridge;
