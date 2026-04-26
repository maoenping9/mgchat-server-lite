const { successResponse, errorResponse, jsonResponse, fetchWithTimeout } = require('../utils/response');
const { log } = require('../utils/logger');

const PROXY_SERVER_URL = 'http://localhost:8016';

function registerProxyRoutes(options) {
  return async (req, res, url) => {
    if (url.pathname === '/api/proxy/status' && req.method === 'GET') {
      const proxyUrl = `${PROXY_SERVER_URL}/api/status`;
      try {
        const response = await fetchWithTimeout(proxyUrl, { method: 'GET' }, 3000);
        const data = await response.json();
        return jsonResponse(res, { success: true, ...data });
      } catch (e) {
        return jsonResponse(res, { success: false, error: '代理服务不可用: ' + e.message, git: false, system: false });
      }
    }

    const proxyActionMatch = url.pathname.match(/^\/api\/proxy\/(git|system)\/(on|off)$/);
    if (proxyActionMatch && req.method === 'POST') {
      const type = proxyActionMatch[1];
      const action = proxyActionMatch[2];
      const proxyUrl = `${PROXY_SERVER_URL}/api/${type}/${action}`;

      try {
        const response = await fetchWithTimeout(proxyUrl, { method: 'POST' }, 5000);
        const data = await response.json();
        return jsonResponse(res, data);
      } catch (e) {
        return jsonResponse(res, { success: false, message: '代理服务不可用: ' + e.message });
      }
    }

    return false;
  };
}

module.exports = { registerProxyRoutes };
