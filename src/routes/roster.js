const { successResponse, errorResponse, jsonResponse } = require('../utils/response');
const { log } = require('../utils/logger');

function registerRosterRoutes(options) {
  const { agentRoster } = options;

  return async (req, res, url) => {
    if (url.pathname === '/api/roster/stats' && req.method === 'GET') {
      const stats = agentRoster.getStats();
      return jsonResponse(res, { success: true, stats });
    }

    if (url.pathname === '/api/roster/agents' && req.method === 'GET') {
      const clawId = url.searchParams.get('clawId');
      const agents = clawId ? agentRoster.getByClaw(clawId) : agentRoster.getActiveAgents();
      return jsonResponse(res, { success: true, agents });
    }

    return false;
  };
}

module.exports = { registerRosterRoutes };
