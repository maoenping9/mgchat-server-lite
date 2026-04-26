const { successResponse, errorResponse, jsonResponse, parseRequestBody } = require('../utils/response');
const { log } = require('../utils/logger');
const fs = require('fs');
const path = require('path');

const CONFIG_PATH = path.join(__dirname, '..', 'claw-config-lite.js');

function loadConfig() {
  try {
    delete require.cache[require.resolve(CONFIG_PATH)];
    return require(CONFIG_PATH);
  } catch (error) {
    return { CLAW_SERVERS: [], LLM_PROVIDERS: [] };
  }
}

function saveConfig(config) {
  const content = `module.exports = ${JSON.stringify(config, null, 2)};`;
  fs.writeFileSync(CONFIG_PATH, content, 'utf8');
}

async function scanLocalLLMServices() {
  const commonPorts = [11434, 12003, 8000, 8080, 5000, 1234, 3000];
  const found = [];
  
  for (const port of commonPorts) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 2000);
      
      // Try with auth header
      const response = await fetch(`http://localhost:${port}/v1/models`, {
        signal: controller.signal,
        headers: { 
          'Content-Type': 'application/json',
          'Authorization': 'Bearer 521521521'
        }
      }).catch(() => null);
      
      // Ollama 特殊处理
      if (response && response.ok) {
        const data = await response.json();
        const models = data.data?.map(m => m.id) || [];
        found.push({
          port,
          url: `http://localhost:${port}/v1`,
          models,
          status: 'online'
        });
      }
    } catch (e) {
      // Port not responding or timeout
    }
  }
  
  return found;
}

function registerProviderRoutes(options) {
  const { providerManager, localClawHandler } = options;

  return async (req, res, url) => {
    if (url.pathname === '/api/providers' && req.method === 'GET') {
      const providers = providerManager.getProviders();
      
      if (localClawHandler && localClawHandler.providerFactory) {
        const llmProviders = localClawHandler.providerFactory.getAllProviders();
        for (const p of llmProviders) {
          providers.push({
            id: p.id,
            name: p.name,
            type: p.type,
            model: p.model,
            baseUrl: p.baseUrl,
            enabled: p.enabled,
            configured: p.validateConfig()
          });
        }
      }
      
      return jsonResponse(res, { success: true, providers });
    }

    if (url.pathname === '/api/providers/scan-local' && req.method === 'GET') {
      try {
        const services = await scanLocalLLMServices();
        return jsonResponse(res, { success: true, services });
      } catch (e) {
        return errorResponse(res, e.message, 500);
      }
    }

    if (url.pathname === '/api/providers/add-local' && req.method === 'POST') {
      try {
        const body = await parseRequestBody(req);
        const { name, baseUrl, apiKey, model } = body;
        
        if (!baseUrl) {
          return errorResponse(res, 'baseUrl is required', 400);
        }
        
        const config = loadConfig();
        const id = `local-${Date.now()}`;
        
        const newProvider = {
          id,
          name: name || `本地 LLM (${baseUrl.match(/:(\d+)/)?.[1] || 'unknown'})`,
          type: 'openai',
          apiKey: apiKey || '',
          model: model || '',
          baseUrl,
          enabled: true
        };
        
        config.LLM_PROVIDERS = config.LLM_PROVIDERS || [];
        config.LLM_PROVIDERS.push(newProvider);
        saveConfig(config);
        
        if (localClawHandler && localClawHandler.providerFactory) {
          localClawHandler.providerFactory.registerProvider(newProvider);
        }
        
        return jsonResponse(res, { success: true, provider: newProvider });
      } catch (e) {
        return errorResponse(res, e.message, 500);
      }
    }

    if (url.pathname === '/api/providers/stats' && req.method === 'GET') {
      const stats = providerManager.getAllUsageStats();
      return jsonResponse(res, { success: true, stats });
    }

    if (url.pathname === '/api/providers/accounts' && req.method === 'GET') {
      const providerId = url.searchParams.get('providerId');
      const accounts = providerId ? providerManager.getAccounts(providerId) : [];
      return jsonResponse(res, { success: true, accounts });
    }

    if (url.pathname === '/api/providers/accounts' && req.method === 'POST') {
      try {
        const data = await parseRequestBody(req);
        const result = providerManager.addAccount(data.providerId, data.account);
        return jsonResponse(res, { success: true, ...result });
      } catch (e) {
        return errorResponse(res, e.message, 400);
      }
    }

    if (url.pathname === '/api/providers/rotate' && req.method === 'POST') {
      try {
        const data = await parseRequestBody(req);
        const result = providerManager.rotateKey(data.providerId);
        return jsonResponse(res, { success: true, result });
      } catch (e) {
        return errorResponse(res, e.message, 400);
      }
    }

    if (url.pathname === '/api/providers/refresh-models' && req.method === 'POST') {
      try {
        const providers = providerManager.getProviders();
        const results = [];
        for (const provider of providers) {
          if (provider.enabled && provider.baseUrl) {
            results.push({
              providerId: provider.id,
              providerName: provider.name,
              status: 'skipped',
              message: 'Model refresh not implemented for this provider'
            });
          }
        }
        return jsonResponse(res, { success: true, refreshed: results.length, results });
      } catch (e) {
        return errorResponse(res, e.message, 500);
      }
    }

    const modelsMatch = url.pathname.match(/^\/api\/providers\/[^/]+\/models$/);
    if (modelsMatch && req.method === 'GET') {
      const providerId = url.pathname.split('/')[3];
      try {
        const provider = providerManager.getProvider(providerId);
        if (!provider) {
          return errorResponse(res, 'Provider not found', 404);
        }
        return jsonResponse(res, { 
          success: true, 
          providerId, 
          models: provider.models || [] 
        });
      } catch (e) {
        return errorResponse(res, e.message, 500);
      }
    }

    return false;
  };
}

module.exports = { registerProviderRoutes };
