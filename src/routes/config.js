const fs = require('fs');
const path = require('path');

const CONFIG_PATH = path.join(__dirname, '..', 'claw-config-lite.js');

function registerConfigRoutes(options) {
  const { localClawHandler, gatewayClients, agentRoster } = options;

  return async (req, res, url) => {
    const parsedUrl = new URL(url, `http://${req.headers.host}`);
    const pathname = parsedUrl.pathname;

    if (!pathname.startsWith('/api/config')) {
      return false;
    }

    const sendJSON = (data, status = 200) => {
      res.writeHead(status, { 
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': req.headers.origin || '*'
      });
      res.end(JSON.stringify(data));
    };

    const sendError = (message, status = 400) => {
      sendJSON({ error: message }, status);
    };

    const parseBody = () => {
      return new Promise((resolve) => {
        let body = '';
        req.on('data', chunk => body += chunk);
        req.on('end', () => {
          try {
            resolve(body ? JSON.parse(body) : {});
          } catch {
            resolve({});
          }
        });
      });
    };

    const loadConfig = () => {
      try {
        delete require.cache[require.resolve(CONFIG_PATH)];
        return require(CONFIG_PATH);
      } catch (error) {
        console.error('[ConfigRoutes] Failed to load config:', error.message);
        return null;
      }
    };

    const saveConfig = (config) => {
      const content = `module.exports = ${JSON.stringify(config, null, 2)};`;
      fs.writeFileSync(CONFIG_PATH, content, 'utf8');
    };

    // GET /api/config - 获取完整配置
    if (req.method === 'GET' && pathname === '/api/config') {
      const config = loadConfig();
      if (!config) {
        return sendError('Failed to load config', 500);
      }
      
      const result = {
        claws: config.CLAW_SERVERS || [],
        providers: (config.LLM_PROVIDERS || []).map(p => ({
          ...p,
          apiKey: p.apiKey ? '***configured***' : null
        }))
      };
      
      if (localClawHandler) {
        result.localClawStatus = localClawHandler.getStatus();
      }
      
      return sendJSON(result);
    }

    // GET /api/config/claws - 获取所有 Claw
    if (req.method === 'GET' && pathname === '/api/config/claws') {
      const config = loadConfig();
      const claws = (config?.CLAW_SERVERS || []).map(claw => ({
        id: claw.id,
        name: claw.name,
        type: claw.type,
        enabled: claw.enabled,
        agentsCount: claw.agents?.length || 0,
        enabledAgents: (claw.agents || []).filter(a => a.enabled !== false).length
      }));
      return sendJSON(claws);
    }

    // GET /api/config/claws/:id - 获取单个 Claw
    const clawDetailMatch = pathname.match(/^\/api\/config\/claws\/([^\/]+)$/);
    if (req.method === 'GET' && clawDetailMatch) {
      const clawId = clawDetailMatch[1];
      const config = loadConfig();
      const claw = (config?.CLAW_SERVERS || []).find(c => c.id === clawId);
      
      if (!claw) {
        return sendError('Claw not found', 404);
      }
      
      return sendJSON(claw);
    }

    // POST /api/config/claws - 添加新 Claw
    if (req.method === 'POST' && pathname === '/api/config/claws') {
      const body = await parseBody();
      
      if (!body.id || !body.name) {
        return sendError('Missing required fields: id, name');
      }
      
      const config = loadConfig();
      const existing = (config?.CLAW_SERVERS || []).find(c => c.id === body.id);
      
      if (existing) {
        return sendError('Claw already exists', 409);
      }
      
      const newClaw = {
        id: body.id,
        name: body.name,
        type: body.type || 'gateway',
        enabled: body.enabled !== false,
        defaultAgent: body.defaultAgent || 'main',
        agents: body.agents || [],
        ...(body.type === 'gateway' ? {
          gatewayUrl: body.gatewayUrl,
          token: body.token,
          deviceId: body.deviceId
        } : {})
      };
      
      config.CLAW_SERVERS = config.CLAW_SERVERS || [];
      config.CLAW_SERVERS.push(newClaw);
      saveConfig(config);
      
      return sendJSON({ success: true, claw: newClaw });
    }

    // PUT /api/config/claws/:id - 更新 Claw
    const clawUpdateMatch = pathname.match(/^\/api\/config\/claws\/([^\/]+)$/);
    if (req.method === 'PUT' && clawUpdateMatch) {
      const clawId = clawUpdateMatch[1];
      const body = await parseBody();
      
      const config = loadConfig();
      const index = (config?.CLAW_SERVERS || []).findIndex(c => c.id === clawId);
      
      if (index === -1) {
        return sendError('Claw not found', 404);
      }
      
      config.CLAW_SERVERS[index] = {
        ...config.CLAW_SERVERS[index],
        ...body,
        id: clawId
      };
      
      saveConfig(config);
      
      return sendJSON({ success: true, claw: config.CLAW_SERVERS[index] });
    }

    // DELETE /api/config/claws/:id - 删除 Claw
    const clawDeleteMatch = pathname.match(/^\/api\/config\/claws\/([^\/]+)$/);
    if (req.method === 'DELETE' && clawDeleteMatch) {
      const clawId = clawDeleteMatch[1];
      
      const config = loadConfig();
      const index = (config?.CLAW_SERVERS || []).findIndex(c => c.id === clawId);
      
      if (index === -1) {
        return sendError('Claw not found', 404);
      }
      
      config.CLAW_SERVERS.splice(index, 1);
      saveConfig(config);
      
      return sendJSON({ success: true });
    }

    // GET /api/config/claws/:id/agents - 获取 Claw 的 Agent 列表
    const agentsListMatch = pathname.match(/^\/api\/config\/claws\/([^\/]+)\/agents$/);
    if (req.method === 'GET' && agentsListMatch) {
      const clawId = agentsListMatch[1];
      const config = loadConfig();
      const claw = (config?.CLAW_SERVERS || []).find(c => c.id === clawId);
      
      if (!claw) {
        return sendError('Claw not found', 404);
      }
      
      return sendJSON(claw.agents || []);
    }

    // POST /api/config/claws/:id/agents - 添加 Agent
    const agentAddMatch = pathname.match(/^\/api\/config\/claws\/([^\/]+)\/agents$/);
    if (req.method === 'POST' && agentAddMatch) {
      const clawId = agentAddMatch[1];
      const body = await parseBody();
      
      if (!body.id || !body.name) {
        return sendError('Missing required fields: id, name');
      }
      
      const config = loadConfig();
      const claw = (config?.CLAW_SERVERS || []).find(c => c.id === clawId);
      
      if (!claw) {
        return sendError('Claw not found', 404);
      }
      
      claw.agents = claw.agents || [];
      const existing = claw.agents.find(a => a.id === body.id);
      
      if (existing) {
        return sendError('Agent already exists', 409);
      }
      
      const newAgent = {
        id: body.id,
        name: body.name,
        icon: body.icon || '🤖',
        enabled: body.enabled !== false,
        llmProvider: body.llmProvider,
        systemPrompt: body.systemPrompt,
        skills: body.skills || [],
        temperature: body.temperature || 0.7,
        maxTokens: body.maxTokens || 4096
      };
      
      claw.agents.push(newAgent);
      saveConfig(config);
      
      return sendJSON({ success: true, agent: newAgent });
    }

    // PUT /api/config/claws/:id/agents/:agentId - 更新 Agent
    const agentUpdateMatch = pathname.match(/^\/api\/config\/claws\/([^\/]+)\/agents\/([^\/]+)$/);
    if (req.method === 'PUT' && agentUpdateMatch) {
      const clawId = agentUpdateMatch[1];
      const agentId = agentUpdateMatch[2];
      const body = await parseBody();
      
      const config = loadConfig();
      const claw = (config?.CLAW_SERVERS || []).find(c => c.id === clawId);
      
      if (!claw) {
        return sendError('Claw not found', 404);
      }
      
      const index = (claw.agents || []).findIndex(a => a.id === agentId);
      
      if (index === -1) {
        return sendError('Agent not found', 404);
      }
      
      claw.agents[index] = {
        ...claw.agents[index],
        ...body,
        id: agentId
      };
      
      saveConfig(config);
      
      return sendJSON({ success: true, agent: claw.agents[index] });
    }

    // DELETE /api/config/claws/:id/agents/:agentId - 删除 Agent
    const agentDeleteMatch = pathname.match(/^\/api\/config\/claws\/([^\/]+)\/agents\/([^\/]+)$/);
    if (req.method === 'DELETE' && agentDeleteMatch) {
      const clawId = agentDeleteMatch[1];
      const agentId = agentDeleteMatch[2];
      
      const config = loadConfig();
      const claw = (config?.CLAW_SERVERS || []).find(c => c.id === clawId);
      
      if (!claw) {
        return sendError('Claw not found', 404);
      }
      
      const index = (claw.agents || []).findIndex(a => a.id === agentId);
      
      if (index === -1) {
        return sendError('Agent not found', 404);
      }
      
      claw.agents.splice(index, 1);
      saveConfig(config);
      
      return sendJSON({ success: true });
    }

    // GET /api/config/providers - 获取 LLM Providers
    if (req.method === 'GET' && pathname === '/api/config/providers') {
      const config = loadConfig();
      const providers = (config?.LLM_PROVIDERS || []).map(p => ({
        id: p.id,
        name: p.name,
        type: p.type,
        model: p.model,
        enabled: p.enabled,
        configured: !!(p.apiKey || p.type === 'ollama')
      }));
      return sendJSON(providers);
    }

    // POST /api/config/providers - 添加 Provider
    if (req.method === 'POST' && pathname === '/api/config/providers') {
      const body = await parseBody();
      
      if (!body.id || !body.type) {
        return sendError('Missing required fields: id, type');
      }
      
      const config = loadConfig();
      config.LLM_PROVIDERS = config.LLM_PROVIDERS || [];
      const existing = config.LLM_PROVIDERS.find(p => p.id === body.id);
      
      if (existing) {
        return sendError('Provider already exists', 409);
      }
      
      const newProvider = {
        id: body.id,
        name: body.name || body.id,
        type: body.type,
        apiKey: body.apiKey,
        model: body.model,
        baseUrl: body.baseUrl,
        enabled: body.enabled !== false
      };
      
      config.LLM_PROVIDERS.push(newProvider);
      saveConfig(config);
      
      return sendJSON({ success: true, provider: { ...newProvider, apiKey: '***' } });
    }

    // PUT /api/config/providers/:id - 更新 Provider
    const providerUpdateMatch = pathname.match(/^\/api\/config\/providers\/([^\/]+)$/);
    if (req.method === 'PUT' && providerUpdateMatch) {
      const providerId = providerUpdateMatch[1];
      const body = await parseBody();
      
      const config = loadConfig();
      const index = (config?.LLM_PROVIDERS || []).findIndex(p => p.id === providerId);
      
      if (index === -1) {
        return sendError('Provider not found', 404);
      }
      
      config.LLM_PROVIDERS[index] = {
        ...config.LLM_PROVIDERS[index],
        ...body,
        id: providerId
      };
      
      saveConfig(config);
      
      return sendJSON({ success: true });
    }

    // DELETE /api/config/providers/:id - 删除 Provider
    const providerDeleteMatch = pathname.match(/^\/api\/config\/providers\/([^\/]+)$/);
    if (req.method === 'DELETE' && providerDeleteMatch) {
      const providerId = providerDeleteMatch[1];
      
      const config = loadConfig();
      const index = (config?.LLM_PROVIDERS || []).findIndex(p => p.id === providerId);
      
      if (index === -1) {
        return sendError('Provider not found', 404);
      }
      
      config.LLM_PROVIDERS.splice(index, 1);
      saveConfig(config);
      
      return sendJSON({ success: true });
    }

    // POST /api/config/reload - 热重载配置
    if (req.method === 'POST' && pathname === '/api/config/reload') {
      try {
        const config = loadConfig();
        
        if (localClawHandler) {
          const lm2clawConfig = (config?.CLAW_SERVERS || []).find(c => c.id === 'lm2claw');
          if (lm2clawConfig) {
            lm2clawConfig.llmProviders = config.LLM_PROVIDERS || [];
            localClawHandler.reloadConfig(lm2clawConfig);
          }
        }
        
        return sendJSON({ success: true, message: 'Configuration reloaded' });
      } catch (error) {
        return sendError(`Failed to reload: ${error.message}`, 500);
      }
    }

    return false;
  };
}

module.exports = { registerConfigRoutes };
