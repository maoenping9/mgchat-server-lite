const { WebSearchProvider } = require('../web-search-provider');
const MiroThinkerSearchProvider = require('../mirothinker-search-provider');
const QCCProvider = require('../qcc-provider');
const { CapabilityRegistry } = require('../capability-registry');
const { SubagentExecutor } = require('../subagent-executor');

let webSearchProvider = null;
let miroThinkerProvider = null;
let qccProvider = null;
let capabilityRegistry = null;
let subagentExecutor = null;

function registerAgentToolsRoutes(options) {
  const { log } = options;
  
  webSearchProvider = options.webSearchProvider || new WebSearchProvider({
    searxngUrl: process.env.SEARXNG_URL || 'http://localhost:8888'
  });
  
  miroThinkerProvider = options.miroThinkerProvider || new MiroThinkerSearchProvider({
    apiUrl: process.env.MIROTHINKER_API_URL || 'http://localhost:8017',
    timeout: parseInt(process.env.MIROTHINKER_TIMEOUT) || 300000
  });
  
  qccProvider = options.qccProvider || new QCCProvider({
    apiUrl: process.env.QCC_API_URL || 'http://localhost:8020',
    timeout: parseInt(process.env.QCC_TIMEOUT) || 120000
  });
  
  capabilityRegistry = options.capabilityRegistry || new CapabilityRegistry();
  subagentExecutor = options.subagentExecutor;

  return async (req, res, url) => {
    const pathname = url.pathname;

    // Web Search API
    if (pathname === '/api/web/search' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
      }
      
      try {
        const { query, engines, categories, maxResults } = JSON.parse(body);
        
        if (!query) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Query is required' }));
          return true;
        }

        const results = await webSearchProvider.search(query, {
          engines,
          categories,
          maxResults
        });

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(results));
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
      return true;
    }

    if (pathname === '/api/web/fetch' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
      }
      
      try {
        const { url: fetchUrl, selector } = JSON.parse(body);
        
        if (!fetchUrl) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'URL is required' }));
          return true;
        }

        const result = await webSearchProvider.fetch(fetchUrl, { selector });

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
      return true;
    }

    if (pathname === '/api/web/status' && req.method === 'GET') {
      const status = webSearchProvider.getStatus();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(status));
      return true;
    }

    console.log('[Agent-Tools] pathname:', pathname, 'method:', req.method);
    
    if (pathname === '/api/mirothinker/search' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
      }
      
      try {
        if (!body || !body.trim()) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Request body is empty' }));
          return true;
        }
        
        const { query } = JSON.parse(body);
        
        if (!query) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Query is required' }));
          return true;
        }

        console.log('[Agent-Tools] MiroThinker search for:', query);
        const result = await miroThinkerProvider.search(query);

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
      } catch (e) {
        console.error('[Agent-Tools] MiroThinker error:', e);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
      return true;
    }

    if (pathname === '/api/mirothinker/status' && req.method === 'GET') {
      const status = await miroThinkerProvider.healthCheck();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ available: status }));
      return true;
    }

    if (pathname === '/api/qcc/company/search' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
      }
      
      try {
        if (!body || !body.trim()) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Request body is empty' }));
          return true;
        }
        
        const { name } = JSON.parse(body);
        
        if (!name) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Company name is required' }));
          return true;
        }

        console.log('[Agent-Tools] QCC search for:', name);
        const result = await qccProvider.searchCompany(name);

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
      } catch (e) {
        console.error('[Agent-Tools] QCC error:', e);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
      return true;
    }

    if (pathname === '/api/qcc/company/shareholders' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
      }
      
      try {
        const { name } = JSON.parse(body);
        if (!name) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Company name is required' }));
          return true;
        }
        const result = await qccProvider.getShareholders(name);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
      return true;
    }

    if (pathname === '/api/qcc/risk/judicial' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
      }
      
      try {
        const { name } = JSON.parse(body);
        if (!name) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Company name is required' }));
          return true;
        }
        const result = await qccProvider.getRiskInfo(name);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
      return true;
    }

    if (pathname === '/api/qcc/status' && req.method === 'GET') {
      const status = await qccProvider.healthCheck();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ available: status }));
      return true;
    }

    // Capability Registry API
    if (pathname === '/api/capabilities' && req.method === 'GET') {
      const stats = capabilityRegistry.getStats();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(stats));
      return true;
    }

    if (pathname === '/api/capabilities/list' && req.method === 'GET') {
      const urlParams = new URL(url.href).searchParams;
      const tag = urlParams.get('tag');
      const category = urlParams.get('category');
      
      let capabilities;
      if (tag) {
        capabilities = capabilityRegistry.findByTag(tag);
      } else if (category) {
        capabilities = capabilityRegistry.findByCategory(category);
      } else {
        capabilities = Array.from(capabilityRegistry.capabilities.values());
      }
      
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(capabilities));
      return true;
    }

    if (pathname === '/api/capabilities/search' && req.method === 'GET') {
      const urlParams = new URL(url.href).searchParams;
      const query = urlParams.get('q');
      
      if (!query) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Query parameter q is required' }));
        return true;
      }

      const results = capabilityRegistry.search(query);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(results));
      return true;
    }

    if (pathname === '/api/capabilities/agent' && req.method === 'GET') {
      const urlParams = new URL(url.href).searchParams;
      const agentId = urlParams.get('agentId');
      const clawId = urlParams.get('clawId');
      
      if (!agentId || !clawId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'agentId and clawId are required' }));
        return true;
      }

      const capabilities = capabilityRegistry.getAgentCapabilities(agentId, clawId);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(capabilities));
      return true;
    }

    if (pathname === '/api/capabilities/grant' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
      }
      
      try {
        const { agentId, clawId, capabilityIds, permissions } = JSON.parse(body);
        
        if (!agentId || !clawId || !capabilityIds) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'agentId, clawId, and capabilityIds are required' }));
          return true;
        }

        const result = capabilityRegistry.grantToAgent(agentId, clawId, capabilityIds, permissions);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, capabilities: result }));
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
      return true;
    }

    // Subagent Executor API
    if (pathname === '/api/subagent/spawn' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
      }
      
      try {
        const { parentAgentId, clawId, task } = JSON.parse(body);
        
        if (!parentAgentId || !clawId || !task) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'parentAgentId, clawId, and task are required' }));
          return true;
        }

        if (!subagentExecutor) {
          res.writeHead(503, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Subagent executor not available' }));
          return true;
        }

        const result = await subagentExecutor.spawn(parentAgentId, clawId, task);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
      return true;
    }

    if (pathname.startsWith('/api/subagent/status')) {
      const urlParams = new URL(url.href).searchParams;
      const taskId = urlParams.get('taskId');
      
      if (!taskId) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'taskId parameter is required' }));
        return true;
      }

      if (!subagentExecutor) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Subagent executor not available' }));
        return true;
      }

      const status = await subagentExecutor.getStatus(taskId);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(status));
      return true;
    }

    if (pathname === '/api/subagent/terminate' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
      }
      
      try {
        const { taskId } = JSON.parse(body);
        
        if (!taskId) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'taskId is required' }));
          return true;
        }

        if (!subagentExecutor) {
          res.writeHead(503, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Subagent executor not available' }));
          return true;
        }

        const result = await subagentExecutor.terminate(taskId);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
      return true;
    }

    if (pathname === '/api/subagent/active' && req.method === 'GET') {
      if (!subagentExecutor) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Subagent executor not available' }));
        return true;
      }

      const active = subagentExecutor.getActiveTasks();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(active));
      return true;
    }

    if (pathname === '/api/subagent/stats' && req.method === 'GET') {
      if (!subagentExecutor) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Subagent executor not available' }));
        return true;
      }

      const stats = subagentExecutor.getStats();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(stats));
      return true;
    }

    return false;
  };
}

module.exports = { registerAgentToolsRoutes };
