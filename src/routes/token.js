const { successResponse, errorResponse, jsonResponse, parseRequestBody } = require('../utils/response');
const { log } = require('../utils/logger');

function registerTokenRoutes(options) {
  const { localTokenAuth } = options;

  return async (req, res, url) => {
    if (url.pathname === '/api/token/generate' && req.method === 'POST') {
      try {
        const data = await parseRequestBody(req);
        const token = localTokenAuth.generateToken(data.userId, data.scopes || []);
        return jsonResponse(res, { success: true, ...token });
      } catch (e) {
        return errorResponse(res, e.message, 400);
      }
    }

    if (url.pathname === '/api/token/verify' && req.method === 'POST') {
      try {
        const data = await parseRequestBody(req);
        const result = localTokenAuth.verifyToken(data.token);
        return jsonResponse(res, result);
      } catch (e) {
        return errorResponse(res, e.message, 400);
      }
    }

    return false;
  };
}

module.exports = { registerTokenRoutes };
