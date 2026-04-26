const { successResponse, errorResponse, jsonResponse, parseRequestBody } = require('../utils/response');
const { log } = require('../utils/logger');

function registerSystemRoutes(options) {
  const { systemMonitor, agentStateManager, CLAW_SERVERS, gatewayClients, localClawHandler } = options;

  return async (req, res, url) => {
    if (url.pathname === '/api/claws' && req.method === 'GET') {
      try {
        const claws = CLAW_SERVERS.map(c => {
          let connected = false;
          let openclawAvailable = false;
          
          const clawType = c.type || 'gateway';
          
          if (clawType === 'local') {
            connected = !!localClawHandler && c.enabled !== false;
            openclawAvailable = connected;
          } else {
            const gatewayClient = gatewayClients?.get(c.id);
            connected = (gatewayClient && gatewayClient.authenticated) || false;
            openclawAvailable = !!gatewayClient;
          }
          
          const agents = (c.agents || []).map(a => ({
            id: a.id || 'unknown',
            name: a.name || a.id || 'Unknown',
            icon: a.icon || '🤖',
            enabled: a.enabled !== false
          }));
          
          return {
            id: c.id,
            name: c.name,
            type: clawType,
            enabled: c.enabled !== false,
            connected,
            openclawAvailable,
            webhookStatus: connected ? 'online' : 'offline',
            agents
          };
        });
        return jsonResponse(res, { success: true, claws });
      } catch (error) {
        log('ERROR', '获取 Claws 列表失败', { error: error.message });
        return errorResponse(res, error.message, 500);
      }
    }

    if (url.pathname === '/api/system/metrics' && req.method === 'GET') {
      try {
        const metrics = await systemMonitor.getAllMetrics();
        return jsonResponse(res, { success: true, ...metrics });
      } catch (e) {
        return errorResponse(res, e.message, 500);
      }
    }

    if (url.pathname === '/api/system/config' && req.method === 'GET') {
      const config = systemMonitor.getConfig();
      const items = systemMonitor.getAvailableItems();
      return jsonResponse(res, { success: true, config, availableItems: items });
    }

    if (url.pathname === '/api/system/config' && req.method === 'POST') {
      try {
        const body = await parseRequestBody(req);
        const newConfig = systemMonitor.setConfig(body);
        return jsonResponse(res, { success: true, config: newConfig });
      } catch (e) {
        return errorResponse(res, e.message, 400);
      }
    }

    if (url.pathname === '/api/agent/states' && req.method === 'GET') {
      const states = agentStateManager.getAllStates();
      return jsonResponse(res, { success: true, states });
    }

    if (url.pathname === '/api/agent/working' && req.method === 'GET') {
      const working = agentStateManager.getWorkingAgents();
      return jsonResponse(res, { success: true, workingAgents: working });
    }

    return false;
  };
}

module.exports = { registerSystemRoutes };
