const { successResponse, errorResponse, jsonResponse, fetchWithTimeout } = require('../utils/response');
const { log } = require('../utils/logger');

function registerHealthRoutes(options) {
  const { gatewayClients, healthCheck, clientManager, groupManager, CLAW_SERVERS } = options;

  return async (req, res, url) => {
    if (url.pathname === '/api/health' && req.method === 'GET') {
      return jsonResponse(res, {
        success: true,
        server: 'mgchat-server-lite',
        version: '1.0.0',
        status: 'healthy',
        timestamp: new Date().toISOString()
      });
    }

    if (url.pathname === '/api/health/full' && req.method === 'GET') {
      try {
        const health = await healthCheck.runAll();
        return jsonResponse(res, health);
      } catch (e) {
        return errorResponse(res, e.message, 500);
      }
    }

    if (url.pathname === '/api/status' && req.method === 'GET') {
      return jsonResponse(res, {
        success: true,
        server: 'mgchat-server-lite',
        version: '1.0.0',
        uptime: process.uptime(),
        clients: clientManager.getStats(),
        groups: groupManager.getAllGroups().length,
        claws: CLAW_SERVERS.length
      });
    }

    if (url.pathname === '/api/vk/status' && req.method === 'GET') {
      try {
        const results = {
          vk: false,
          embedding: false,
          llm: false,
          details: {}
        };

        try {
          const vkHealth = await fetchWithTimeout('http://localhost:9622/health', {}, 3000);
          results.vk = vkHealth.ok;
          results.details.vk = 'ok';
        } catch (e) {
          results.details.vk = 'offline: ' + e.message;
        }

        try {
          const ebHealth = await fetchWithTimeout('http://127.0.0.1:9997/v1/models', {}, 3000);
          const ebData = await ebHealth.json();
          results.embedding = ebHealth.ok && ebData.data && ebData.data.length > 0;
          results.details.embedding = results.embedding ? 'ok' : 'no models';
        } catch (e) {
          results.details.embedding = 'offline: ' + e.message;
        }

        try {
          const llmHealth = await fetchWithTimeout('http://localhost:11005/v1/models', {}, 3000);
          const llmData = await llmHealth.json();
          results.llm = llmHealth.ok && llmData.data && llmData.data.length > 0;
          results.details.llm = results.llm ? 'ok (' + llmData.data.length + ' models)' : 'no models';
        } catch (e) {
          results.details.llm = 'offline: ' + e.message;
        }

        let status = 'offline';
        if (results.vk) {
          if (results.embedding && results.llm) {
            status = 'online';
          } else {
            status = 'warning';
          }
        }

        return jsonResponse(res, {
          success: results.vk,
          status,
          results,
          message: status === 'online' ? '全部正常' :
                   status === 'warning' ? '部分服务异常' : '服务未启动'
        });
      } catch (e) {
        return jsonResponse(res, { success: false, status: 'offline', error: e.message });
      }
    }

    if (url.pathname === '/api/vk/test' && req.method === 'POST') {
      const VK_URL = 'http://localhost:9622';
      const testResults = {
        write: false,
        read: false,
        extract: false,
        search: false,
        details: {}
      };

      try {
        try {
          const createRes = await fetchWithTimeout(`${VK_URL}/api/v1/sessions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' }
          }, 5000);
          const createData = await createRes.json();
          const sessionId = createData.result?.session_id;

          if (sessionId) {
            const msgRes = await fetchWithTimeout(`${VK_URL}/api/v1/sessions/${sessionId}/messages`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ role: 'user', content: 'VK状态测试消息' })
            }, 5000);
            const msgData = await msgRes.json();
            testResults.write = msgData.status === 'ok';
            testResults.details.write = testResults.write ? 'ok' : 'failed';

            try {
              const readRes = await fetchWithTimeout(`${VK_URL}/api/v1/content/read?uri=viking://session/${sessionId}/messages.jsonl`, {}, 3000);
              const readData = await readRes.json();
              testResults.read = readData.status === 'ok' && readData.result && readData.result.length > 0;
              testResults.details.read = testResults.read ? 'ok' : 'no data';
            } catch (e) {
              testResults.details.read = 'error: ' + e.message;
            }

            try {
              const sessionInfo = await fetchWithTimeout(`${VK_URL}/api/v1/sessions/${sessionId}`, {}, 3000);
              const sessionData = await sessionInfo.json();
              testResults.extract = sessionData.status === 'ok' && sessionData.result?.session_id === sessionId;
              testResults.details.extract = testResults.extract ? 'ok (api ready)' : 'failed';
            } catch (e) {
              testResults.details.extract = 'error: ' + e.message;
            }
          } else {
            testResults.details.write = 'failed to create session';
          }
        } catch (e) {
          testResults.details.write = 'error: ' + e.message;
        }

        try {
          const searchRes = await fetchWithTimeout(`${VK_URL}/api/v1/search/find`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ query: '测试', limit: 1 })
          }, 5000);
          const searchData = await searchRes.json();
          testResults.search = searchData.status === 'ok';
          testResults.details.search = testResults.search ? 'ok' : searchData.error?.message || 'failed';
        } catch (e) {
          testResults.details.search = 'error: ' + e.message;
        }

        const allOk = testResults.write && testResults.read && testResults.extract && testResults.search;
        const partialOk = testResults.write || testResults.read;

        let status = 'offline';
        if (allOk) {
          status = 'online';
        } else if (partialOk) {
          status = 'warning';
        }

        return jsonResponse(res, {
          success: allOk,
          status,
          results: testResults,
          message: allOk ? '全部功能正常' :
                   partialOk ? '部分功能异常' : '功能不可用'
        });
      } catch (e) {
        return jsonResponse(res, { success: false, status: 'offline', error: e.message, results: testResults });
      }
    }

    return false;
  };
}

module.exports = { registerHealthRoutes };
