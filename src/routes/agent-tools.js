const { WebSearchProvider } = require('../web-search-provider');
const { CapabilityRegistry } = require('../capability-registry');
const { SubagentExecutor } = require('../subagent-executor');

let webSearchProvider = null;
let capabilityRegistry = null;
let subagentExecutor = null;

function registerAgentToolsRoutes(options) {
  const { log } = options;
  
  webSearchProvider = options.webSearchProvider || new WebSearchProvider({
    searxngUrl: process.env.SEARXNG_URL || 'http://localhost:8888'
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
