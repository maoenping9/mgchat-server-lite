const { successResponse, errorResponse, jsonResponse, parseRequestBody } = require('../utils/response');
const { log } = require('../utils/logger');

function registerCronRoutes(options) {
  const { cronScheduler } = options;

  return async (req, res, url) => {
    if (url.pathname === '/api/cron/list' && req.method === 'GET') {
      return jsonResponse(res, { success: true, jobs: cronScheduler.list() });
    }

    if (url.pathname === '/api/cron/add' && req.method === 'POST') {
      try {
        const data = await parseRequestBody(req);
        const job = cronScheduler.schedule(data);
        return jsonResponse(res, { success: true, job });
      } catch (e) {
        return jsonResponse(res, { success: false, error: e.message });
      }
    }

    if (url.pathname === '/api/cron/remove' && req.method === 'POST') {
      try {
        const data = await parseRequestBody(req);
        const result = cronScheduler.remove(data.jobId);
        return jsonResponse(res, { success: result });
      } catch (e) {
        return jsonResponse(res, { success: false, error: e.message });
      }
    }

    if (url.pathname === '/api/cron/enable' && req.method === 'POST') {
      try {
        const data = await parseRequestBody(req);
        const job = cronScheduler.enable(data.jobId);
        return jsonResponse(res, { success: !!job, job });
      } catch (e) {
        return jsonResponse(res, { success: false, error: e.message });
      }
    }

    if (url.pathname === '/api/cron/disable' && req.method === 'POST') {
      try {
        const data = await parseRequestBody(req);
        const job = cronScheduler.disable(data.jobId);
        return jsonResponse(res, { success: !!job, job });
      } catch (e) {
        return jsonResponse(res, { success: false, error: e.message });
      }
    }

    return false;
  };
}

module.exports = { registerCronRoutes };
