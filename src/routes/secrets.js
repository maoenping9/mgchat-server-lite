const { successResponse, errorResponse, jsonResponse, parseRequestBody } = require('../utils/response');
const { log } = require('../utils/logger');

function registerSecretsRoutes(options) {
  const { secretManager } = options;

  return async (req, res, url) => {
    if (url.pathname === '/api/secrets' && req.method === 'GET') {
      const keys = secretManager.listKeys();
      return jsonResponse(res, { success: true, keys });
    }

    if (url.pathname === '/api/secrets' && req.method === 'POST') {
      try {
        const data = await parseRequestBody(req);
        secretManager.store(data.key, data.value, data.metadata);
        return successResponse(res, {});
      } catch (e) {
        return errorResponse(res, e.message, 400);
      }
    }

    if (url.pathname.startsWith('/api/secrets/') && req.method === 'GET') {
      const key = url.pathname.substring('/api/secrets/'.length);
      const value = secretManager.retrieve(key);
      if (value === null) {
        return errorResponse(res, 'Secret not found', 404);
      }
      return jsonResponse(res, { success: true, value });
    }

    if (url.pathname.startsWith('/api/secrets/') && req.method === 'DELETE') {
      const key = url.pathname.substring('/api/secrets/'.length);
      const deleted = secretManager.delete(key);
      return jsonResponse(res, { success: deleted });
    }

    return false;
  };
}

module.exports = { registerSecretsRoutes };
