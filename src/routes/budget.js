const { successResponse, errorResponse, jsonResponse, parseRequestBody } = require('../utils/response');
const { log } = require('../utils/logger');

function registerBudgetRoutes(options) {
  const { budgetTracker, auditTimeline } = options;

  return async (req, res, url) => {
    if (url.pathname === '/api/audit/query' && req.method === 'GET') {
      const events = auditTimeline.query({
        clawId: url.searchParams.get('clawId'),
        agentId: url.searchParams.get('agentId'),
        type: url.searchParams.get('type'),
        startTime: url.searchParams.get('startTime') ? parseInt(url.searchParams.get('startTime')) : null,
        endTime: url.searchParams.get('endTime') ? parseInt(url.searchParams.get('endTime')) : null,
        limit: parseInt(url.searchParams.get('limit') || '100')
      });
      return jsonResponse(res, { success: true, events, stats: auditTimeline.getStats() });
    }

    if (url.pathname === '/api/audit/stats' && req.method === 'GET') {
      return jsonResponse(res, { success: true, stats: auditTimeline.getStats() });
    }

    if (url.pathname === '/api/budget/usage' && req.method === 'GET') {
      const clawId = url.searchParams.get('clawId');
      const agentId = url.searchParams.get('agentId');
      if (!clawId || !agentId) {
        return errorResponse(res, 'Missing clawId or agentId', 400);
      }
      const usage = budgetTracker.getUsage(clawId, agentId);
      return jsonResponse(res, { success: true, usage });
    }

    if (url.pathname === '/api/budget/all' && req.method === 'GET') {
      return jsonResponse(res, { success: true, limits: budgetTracker.getAllLimits(), usage: budgetTracker.getAllUsage() });
    }

    if (url.pathname === '/api/budget/limit' && req.method === 'POST') {
      try {
        const data = await parseRequestBody(req);
        budgetTracker.setLimit(data.clawId, data.agentId, data.limit);
        return successResponse(res, {});
      } catch (e) {
        return errorResponse(res, e.message, 400);
      }
    }

    return false;
  };
}

module.exports = { registerBudgetRoutes };
