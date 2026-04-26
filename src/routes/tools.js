const { successResponse, errorResponse, jsonResponse, parseRequestBody } = require('../utils/response');
const { log } = require('../utils/logger');

function registerToolsRoutes(options) {
  const { toolManager } = options;

  return async (req, res, url) => {
    if (url.pathname === '/api/tools/execute' && req.method === 'POST') {
      try {
        const body = await parseRequestBody(req);
        const results = await toolManager.executeBatch(
          body.tool_calls || [body],
          body.context || {}
        );
        return jsonResponse(res, { success: true, results });
      } catch (error) {
        log('ERROR', 'Tool execution failed', { error: error.message });
        return errorResponse(res, error.message, 500);
      }
    }

    if (url.pathname === '/api/tools' && req.method === 'GET') {
      return jsonResponse(res, { success: true, tools: toolManager.listTools() });
    }

    if (url.pathname === '/api/tools/register' && req.method === 'POST') {
      try {
        const body = await parseRequestBody(req);
        const tool = toolManager.registerTool(body);
        return jsonResponse(res, { success: true, tool });
      } catch (error) {
        return errorResponse(res, error.message, 500);
      }
    }

    if (url.pathname === '/api/tools/logs' && req.method === 'GET') {
      const limit = parseInt(url.searchParams.get('limit') || '100');
      const source = url.searchParams.get('source');
      const clawId = url.searchParams.get('clawId');
      const logs = toolManager.getLogs(limit, { source, clawId });
      return jsonResponse(res, { success: true, logs });
    }

    return false;
  };
}

module.exports = { registerToolsRoutes };
