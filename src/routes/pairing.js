const { successResponse, errorResponse, jsonResponse, parseRequestBody } = require('../utils/response');
const { log } = require('../utils/logger');

function registerPairingRoutes(options) {
  const { devicePairingSecurity } = options;

  return async (req, res, url) => {
    if (url.pathname === '/api/pairing/generate' && req.method === 'POST') {
      try {
        const data = await parseRequestBody(req);
        const result = devicePairingSecurity.generatePairingRequest(data);
        return jsonResponse(res, result);
      } catch (e) {
        return jsonResponse(res, { success: false, error: e.message });
      }
    }

    if (url.pathname === '/api/pairing/validate' && req.method === 'POST') {
      try {
        const data = await parseRequestBody(req);
        const result = devicePairingSecurity.validateCode(data.pairingId, data.code);
        return jsonResponse(res, result);
      } catch (e) {
        return jsonResponse(res, { valid: false, error: e.message });
      }
    }

    if (url.pathname === '/api/pairing/confirm' && req.method === 'POST') {
      try {
        const data = await parseRequestBody(req);
        const result = devicePairingSecurity.confirmPairing(data.pairingId, data.deviceInfo);
        return jsonResponse(res, result);
      } catch (e) {
        return jsonResponse(res, { success: false, error: e.message });
      }
    }

    return false;
  };
}

module.exports = { registerPairingRoutes };
