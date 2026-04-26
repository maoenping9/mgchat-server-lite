const url = require('url');

function registerMCPRoutes(options) {
  const { mcpServiceManager, mcpConfigManager } = options;
  
  return async (req, res, parsedUrl) => {
    const pathname = parsedUrl.pathname;
    const method = req.method;
    
    if (!pathname.startsWith('/api/mcp')) {
      return false;
    }
    
    if (!mcpServiceManager) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'MCP service not initialized' }));
      return true;
    }
    
    const path = pathname.replace('/api/mcp', '');
    
    try {
      if (method === 'GET' && path === '/servers') {
        return await handleListServers(req, res, mcpServiceManager);
      }
      
      if (method === 'GET' && path.match(/^\/servers\/[^/]+$/)) {
        const serverName = path.split('/')[2];
        return await handleGetServer(req, res, serverName, mcpServiceManager, mcpConfigManager);
      }
      
      if (method === 'POST' && path.match(/^\/servers\/[^/]+\/start$/)) {
        const serverName = path.split('/')[2];
        return await handleStartServer(req, res, serverName, mcpServiceManager, mcpConfigManager);
      }
      
      if (method === 'POST' && path.match(/^\/servers\/[^/]+\/stop$/)) {
        const serverName = path.split('/')[2];
        return await handleStopServer(req, res, serverName, mcpServiceManager);
      }
      
      if (method === 'POST' && path.match(/^\/servers\/[^/]+\/restart$/)) {
        const serverName = path.split('/')[2];
        return await handleRestartServer(req, res, serverName, mcpServiceManager, mcpConfigManager);
      }
      
      if (method === 'GET' && path === '/tools') {
        return await handleListTools(req, res, mcpServiceManager);
      }
      
      if (method === 'GET' && path.match(/^\/tools\/[^/]+$/)) {
        const toolKey = decodeURIComponent(path.split('/')[2]);
        return await handleGetTool(req, res, toolKey, mcpServiceManager);
      }
      
      if (method === 'POST' && path === '/execute') {
        return await handleExecuteTool(req, res, mcpServiceManager);
      }
      
      if (method === 'GET' && path === '/status') {
        return await handleGetStatus(req, res, mcpServiceManager);
      }
      
      if (method === 'GET' && path === '/config') {
        return await handleGetConfig(req, res, mcpConfigManager);
      }

      if (method === 'GET' && path.match(/^\/servers\/[^/]+\/tools$/)) {
        const serverName = path.split('/')[2];
        return await handleGetServerTools(req, res, serverName, mcpServiceManager);
      }

      if (method === 'GET' && path === '/bindings') {
        return await handleGetBindings(req, res);
      }

      if (method === 'POST' && path === '/bind') {
        return await handleBindTool(req, res);
      }

      if (method === 'POST' && path === '/unbind') {
        return await handleUnbindTool(req, res);
      }

      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found' }));
      return true;
      
    } catch (error) {
      console.error('[MCPRoutes] Error:', error);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: error.message }));
      return true;
    }
  };
}

async function handleListServers(req, res, mcpServiceManager) {
  const statuses = mcpServiceManager.getAllServerStatuses();
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ servers: statuses }));
  return true;
}

async function handleGetServer(req, res, serverName, mcpServiceManager, mcpConfigManager) {
  const status = mcpServiceManager.getServerStatus(serverName);
  if (!status || status.status === 'stopped') {
    const config = mcpConfigManager ? mcpConfigManager.getServer(serverName) : null;
    if (!config) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: `Server not found: ${serverName}` }));
      return true;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ 
      name: serverName, 
      status: 'stopped', 
      config 
    }));
    return true;
  }
  
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(status));
  return true;
}

async function handleStartServer(req, res, serverName, mcpServiceManager, mcpConfigManager) {
  const config = mcpConfigManager ? mcpConfigManager.getServer(serverName) : null;
  if (!config) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: `Server not found: ${serverName}` }));
    return true;
  }
  
  if (!config.enabled) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: `Server ${serverName} is disabled` }));
    return true;
  }
  
  const status = await mcpServiceManager.startServer(serverName, config);
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(status));
  return true;
}

async function handleStopServer(req, res, serverName, mcpServiceManager) {
  const success = await mcpServiceManager.stopServer(serverName);
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ success, message: `Server ${serverName} stopped` }));
  return true;
}

async function handleRestartServer(req, res, serverName, mcpServiceManager, mcpConfigManager) {
  const status = await mcpServiceManager.restartServer(serverName);
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(status));
  return true;
}

async function handleListTools(req, res, mcpServiceManager) {
  const tools = mcpServiceManager.getAllTools();
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ 
    count: tools.length, 
    tools: tools.map(t => ({
      key: `${t.serverName}:${t.toolName}`,
      serverName: t.serverName,
      toolName: t.toolName,
      description: t.description
    }))
  }));
  return true;
}

async function handleGetTool(req, res, toolKey, mcpServiceManager) {
  const tool = mcpServiceManager.getTool(toolKey);
  if (!tool) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: `Tool not found: ${toolKey}` }));
    return true;
  }
  
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(tool));
  return true;
}

async function handleExecuteTool(req, res, mcpServiceManager) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
  }
  
  const { serverName, toolName, args } = JSON.parse(body);
  
  if (!serverName || !toolName) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'serverName and toolName are required' }));
    return true;
  }
  
  const result = await mcpServiceManager.executeTool(serverName, toolName, args || {});
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ 
    serverName, 
    toolName, 
    result 
  }));
  return true;
}

async function handleGetStatus(req, res, mcpServiceManager) {
  const status = mcpServiceManager.getStatus();
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(status));
  return true;
}

async function handleGetConfig(req, res, mcpConfigManager) {
  if (!mcpConfigManager) {
    res.writeHead(503, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Config manager not available' }));
    return true;
  }
  const status = mcpConfigManager.getStatus();
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(status));
  return true;
}

async function handleGetServerTools(req, res, serverName, mcpServiceManager) {
  try {
    const tools = mcpServiceManager.getToolsByServer(serverName);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ serverName, tools }));
    return true;
  } catch (error) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ serverName, tools: [], error: error.message }));
    return true;
  }
}

let toolBindings = [];

async function handleGetBindings(req, res) {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ bindings: toolBindings }));
  return true;
}

async function handleBindTool(req, res) {
  let body = '';
  for await (const chunk of req) { body += chunk; }
  const { toolName, agentName } = JSON.parse(body);
  if (!toolName || !agentName) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: false, error: 'toolName and agentName required' }));
    return true;
  }
  const existing = toolBindings.findIndex(b => b.toolName === toolName);
  if (existing >= 0) {
    toolBindings[existing].agentName = agentName;
  } else {
    toolBindings.push({ toolName, agentName, boundAt: new Date().toISOString() });
  }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ success: true }));
  return true;
}

async function handleUnbindTool(req, res) {
  let body = '';
  for await (const chunk of req) { body += chunk; }
  const { toolName } = JSON.parse(body);
  if (!toolName) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: false, error: 'toolName required' }));
    return true;
  }
  toolBindings = toolBindings.filter(b => b.toolName !== toolName);
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ success: true }));
  return true;
}

module.exports = { registerMCPRoutes };
