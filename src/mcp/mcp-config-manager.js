const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');

class MCPConfigManager extends EventEmitter {
  constructor(options = {}) {
    super();
    this.configPath = options.configPath || path.join(__dirname, '../../config/mcp-servers.json');
    this.config = { servers: {} };
    this.watchEnabled = options.watchEnabled !== false;
    this.watcher = null;
    this.logCallback = options.logCallback || console.log;
  }

  log(level, message, meta = {}) {
    this.logCallback(`[${level}] [MCPConfig] ${message}`, meta);
    this.emit('log', { level, message, meta });
  }

  load() {
    try {
      if (!fs.existsSync(this.configPath)) {
        this.log('WARN', `配置文件不存在: ${this.configPath}, 使用默认配置`);
        this.config = this._getDefaultConfig();
        this._saveConfig();
        return this.config;
      }

      const rawContent = fs.readFileSync(this.configPath, 'utf-8');
      const rawConfig = JSON.parse(rawContent);
      
      this.config = this._processConfig(rawConfig);
      this.log('INFO', `已加载配置: ${Object.keys(this.config.servers).length} 个服务器`);
      
      if (this.watchEnabled && !this.watcher) {
        this._startWatcher();
      }
      
      return this.config;
    } catch (error) {
      this.log('ERROR', `加载配置失败: ${error.message}`);
      this.config = this._getDefaultConfig();
      return this.config;
    }
  }

  _processConfig(rawConfig) {
    const processed = { servers: {} };
    
    for (const [name, serverConfig] of Object.entries(rawConfig.servers || {})) {
      processed.servers[name] = this._processServerConfig(serverConfig);
    }
    
    return processed;
  }

  _processServerConfig(config) {
    const processed = { ...config };
    
    if (processed.env) {
      const processedEnv = {};
      for (const [key, value] of Object.entries(processed.env)) {
        if (typeof value === 'string') {
          processedEnv[key] = this._replaceEnvVars(value);
        } else {
          processedEnv[key] = value;
        }
      }
      processed.env = processedEnv;
    }
    
    if (processed.enabled === undefined) {
      processed.enabled = true;
    }
    
    return processed;
  }

  _replaceEnvVars(value) {
    return value.replace(/\$\{([^}]+)\}/g, (match, expr) => {
      const parts = expr.split(':-');
      const envVar = parts[0];
      const defaultValue = parts.length > 1 ? parts[1] : '';
      
      return process.env[envVar] || defaultValue;
    });
  }

  _getDefaultConfig() {
    return {
      servers: {
        searxng: {
          enabled: true,
          type: 'local',
          module: 'searxng_mcp_server',
          env: {
            SEARXNG_URL: '${SEARXNG_URL:-http://localhost:8888}'
          }
        },
        local_python: {
          enabled: true,
          type: 'local',
          module: 'local_python_mcp_server',
          env: {
            PYTHON_PATH: '${PYTHON_PATH:-python3}',
            TIMEOUT: '60000'
          }
        },
        reading: {
          enabled: true,
          type: 'local',
          module: 'reading_mcp_server',
          env: {}
        }
      }
    };
  }

  _saveConfig() {
    try {
      const dir = path.dirname(this.configPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(this.configPath, JSON.stringify(this.config, null, 2));
      this.log('INFO', '配置已保存');
    } catch (error) {
      this.log('ERROR', `保存配置失败: ${error.message}`);
    }
  }

  _startWatcher() {
    try {
      this.watcher = fs.watch(this.configPath, (eventType) => {
        if (eventType === 'change') {
          this.log('INFO', '检测到配置文件变更，重新加载');
          this.load();
          this.emit('config_changed', this.config);
        }
      });
      this.log('INFO', '配置文件监听已启动');
    } catch (error) {
      this.log('WARN', `无法监听配置文件: ${error.message}`);
    }
  }

  stopWatcher() {
    if (this.watcher) {
      this.watcher.close();
      this.watcher = null;
      this.log('INFO', '配置文件监听已停止');
    }
  }

  getServer(name) {
    return this.config.servers[name] || null;
  }

  getAllServers() {
    return this.config.servers;
  }

  getEnabledServers() {
    const enabled = {};
    for (const [name, config] of Object.entries(this.config.servers)) {
      if (config.enabled) {
        enabled[name] = config;
      }
    }
    return enabled;
  }

  setServer(name, config) {
    this.config.servers[name] = this._processServerConfig(config);
    this._saveConfig();
    this.emit('server_updated', { name, config: this.config.servers[name] });
    return this.config.servers[name];
  }

  removeServer(name) {
    if (this.config.servers[name]) {
      delete this.config.servers[name];
      this._saveConfig();
      this.emit('server_removed', { name });
      return true;
    }
    return false;
  }

  enableServer(name) {
    if (this.config.servers[name]) {
      this.config.servers[name].enabled = true;
      this._saveConfig();
      return true;
    }
    return false;
  }

  disableServer(name) {
    if (this.config.servers[name]) {
      this.config.servers[name].enabled = false;
      this._saveConfig();
      return true;
    }
    return false;
  }

  getStatus() {
    return {
      configPath: this.configPath,
      serverCount: Object.keys(this.config.servers).length,
      enabledCount: Object.keys(this.getEnabledServers()).length,
      servers: Object.keys(this.config.servers)
    };
  }
}

module.exports = { MCPConfigManager };
