const fs = require('fs');
const path = require('path');

class AgentConfigManager {
  constructor(config = {}) {
    this.configDir = config.configDir || path.join(__dirname, '../../config/agents');
    this.configs = new Map();
    this.logCallback = config.logCallback || console.log;
  }

  log(level, message) {
    this.logCallback(`[${level}] ${message}`);
  }

  loadAll() {
    if (!fs.existsSync(this.configDir)) {
      fs.mkdirSync(this.configDir, { recursive: true });
      this._createDefaultConfigs();
    }

    const files = fs.readdirSync(this.configDir).filter(f => f.endsWith('.json'));
    for (const file of files) {
      try {
        const config = JSON.parse(fs.readFileSync(path.join(this.configDir, file), 'utf-8'));
        const name = file.replace('.json', '');
        this.configs.set(name, config);
        this.log('INFO', `[AgentConfig] Loaded: ${name}`);
      } catch (e) {
        this.log('WARN', `[AgentConfig] Failed to load ${file}: ${e.message}`);
      }
    }

    return this.configs;
  }

  get(name) {
    return this.configs.get(name);
  }

  getAll() {
    return Object.fromEntries(this.configs);
  }

  set(name, config) {
    this.configs.set(name, config);
    this._save(name, config);
    return config;
  }

  _save(name, config) {
    const filePath = path.join(this.configDir, `${name}.json`);
    fs.writeFileSync(filePath, JSON.stringify(config, null, 2));
    this.log('INFO', `[AgentConfig] Saved: ${name}`);
  }

  _createDefaultConfigs() {
    const defaultConfig = {
      name: 'default',
      description: '默认 Agent 配置',
      main_agent: {
        tools: ['tool-python', 'tool-vqa', 'tool-transcribe', 'tool-reasoning', 'tool-reader'],
        max_turns: 20,
        system_prompt: '你是一个智能助手，能够使用各种工具来帮助用户解决问题。'
      },
      sub_agents: null,
      keep_tool_result: -1,
      context_compress_limit: 0,
      llm: {
        provider: 'openai',
        model: 'gpt-4-turbo',
        temperature: 0.7,
        max_tokens: 4096
      }
    };

    this._save('default', defaultConfig);

    const researchConfig = {
      name: 'research',
      description: '深度研究模式配置',
      main_agent: {
        tools: ['tool-python', 'search', 'jina_scrape_llm_summary', 'tool-reader'],
        max_turns: 200,
        system_prompt: '你是一个研究助手，能够进行深度搜索和分析。'
      },
      sub_agents: {
        'agent-browsing': {
          tools: ['tool-google-search', 'tool-vqa', 'tool-reader', 'tool-python'],
          max_turns: 50,
          system_prompt: '你是一个浏览助手，负责搜索和收集信息。'
        }
      },
      keep_tool_result: 5,
      context_compress_limit: 0,
      llm: {
        provider: 'openai',
        model: 'gpt-4-turbo',
        temperature: 0.3,
        max_tokens: 8192
      }
    };

    this._save('research', researchConfig);

    const chatConfig = {
      name: 'chat',
      description: '快速聊天模式配置',
      main_agent: {
        tools: [],
        max_turns: 1,
        system_prompt: '你是一个友好的聊天助手。'
      },
      sub_agents: null,
      keep_tool_result: -1,
      context_compress_limit: 0,
      llm: {
        provider: 'openai',
        model: 'gpt-3.5-turbo',
        temperature: 0.9,
        max_tokens: 2048
      }
    };

    this._save('chat', chatConfig);

    
    const programmerConfig = {
      name: 'programmer',
      description: '程序员模式 - 代码开发和文件操作',
      main_agent: {
        tools: [
          'trae-read_file',
          'trae-write_file', 
          'trae-run_command',
          'trae-search_files',
          'trae-list_directory',
          'tool-python',
          'search'
        ],
        max_turns: 50,
        system_prompt: '你是一个专业的程序员助手，能够读写文件、执行命令、搜索代码。你可以操作本地和远程文件系统。'
      },
      sub_agents: null,
      keep_tool_result: 5,
      context_compress_limit: 0,
      llm: {
        provider: 'openai',
        model: 'gpt-4-turbo',
        temperature: 0.3,
        max_tokens: 8192
      }
    };

    this._save('programmer', programmerConfig);

    this.log('INFO', '[AgentConfig] Created default configurations');
  }

  createMCPConfig(agentConfig, env = process.env) {
    const servers = [];
    const tools = agentConfig.main_agent?.tools || [];

    for (const toolId of tools) {
      const serverConfig = this._getMCPToolConfig(toolId, env);
      if (serverConfig) {
        servers.push(serverConfig);
      }
    }

    if (agentConfig.sub_agents) {
      for (const subAgent of Object.values(agentConfig.sub_agents)) {
        for (const toolId of (subAgent.tools || [])) {
          const serverConfig = this._getMCPToolConfig(toolId, env);
          if (serverConfig && !servers.find(s => s.name === serverConfig.name)) {
            servers.push(serverConfig);
          }
        }
      }
    }

    return servers;
  }

  _getMCPToolConfig(toolId, env) {
    const toolConfigs = {
      'tool-python': {
        name: 'tool-python',
        module: 'python_mcp_server',
        env: { E2B_API_KEY: env.E2B_API_KEY }
      },
      'tool-google-search': {
        name: 'tool-google-search',
        module: 'searching_google_mcp_server',
        env: { SERPER_API_KEY: env.SERPER_API_KEY }
      },
      'search': {
        name: 'search',
        module: 'searching_google_mcp_server',
        env: { SERPER_API_KEY: env.SERPER_API_KEY }
      },
      'jina_scrape_llm_summary': {
        name: 'jina_scrape_llm_summary',
        module: 'jina_scrape_llm_summary',
        env: {
          JINA_API_KEY: env.JINA_API_KEY,
          SUMMARY_LLM_BASE_URL: env.SUMMARY_LLM_BASE_URL
        }
      },
      'tool-reader': {
        name: 'tool-reader',
        module: 'reader_mcp_server',
        env: {}
      },
      'tool-vqa': {
        name: 'tool-vqa',
        module: 'vqa_mcp_server',
        env: {}
      },
      'tool-transcribe': {
        name: 'tool-transcribe',
        module: 'transcribe_mcp_server',
        env: {}
      },
      'tool-reasoning': {
        name: 'tool-reasoning',
        module: 'reasoning_mcp_server',
        env: {}
      },
      'trae-read_file': {
        name: 'trae-read_file',
        module: 'trae_mcp_server',
        env: { TRAE_MCP_HOST: env.TRAE_MCP_HOST, TRAE_MCP_PORT: env.TRAE_MCP_PORT }
      },
      'trae-write_file': {
        name: 'trae-write_file',
        module: 'trae_mcp_server',
        env: { TRAE_MCP_HOST: env.TRAE_MCP_HOST, TRAE_MCP_PORT: env.TRAE_MCP_PORT }
      },
      'trae-run_command': {
        name: 'trae-run_command',
        module: 'trae_mcp_server',
        env: { TRAE_MCP_HOST: env.TRAE_MCP_HOST, TRAE_MCP_PORT: env.TRAE_MCP_PORT }
      },
      'trae-search_files': {
        name: 'trae-search_files',
        module: 'trae_mcp_server',
        env: { TRAE_MCP_HOST: env.TRAE_MCP_HOST, TRAE_MCP_PORT: env.TRAE_MCP_PORT }
      },
      'trae-list_directory': {
        name: 'trae-list_directory',
        module: 'trae_mcp_server',
        env: { TRAE_MCP_HOST: env.TRAE_MCP_HOST, TRAE_MCP_PORT: env.TRAE_MCP_PORT }
      }
    };

    return toolConfigs[toolId];
  }

  delete(name) {
    if (this.configs.has(name)) {
      this.configs.delete(name);
      const filePath = path.join(this.configDir, `${name}.json`);
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
      this.log('INFO', `[AgentConfig] Deleted: ${name}`);
      return true;
    }
    return false;
  }

  list() {
    return Array.from(this.configs.keys());
  }
}

module.exports = { AgentConfigManager };
