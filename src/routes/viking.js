const { successResponse, errorResponse, jsonResponse, parseRequestBody } = require('../utils/response');
const { log } = require('../utils/logger');
const fs = require('fs');
const path = require('path');

function registerVikingRoutes(options) {
  const { openViking, DATA_PATH } = options;

  return async (req, res, url) => {
    if (url.pathname === '/api/memory' && req.method === 'GET') {
      const memoryPath = path.join(DATA_PATH, 'memory');
      const result = { success: true, memories: [] };
      try {
        if (fs.existsSync(memoryPath)) {
          const files = fs.readdirSync(memoryPath).filter(f => f.endsWith('.json'));
          for (const file of files) {
            const data = JSON.parse(fs.readFileSync(path.join(memoryPath, file), 'utf8'));
            result.memories.push(data);
          }
        }
      } catch (e) {
        log('ERROR', '读取记忆失败', { error: e.message });
      }
      return jsonResponse(res, result);
    }

    if (url.pathname === '/api/memory/qmd/status' && req.method === 'GET') {
      const qmdPath = '/mnt/mep/mgchat/storage/memory/qmd';
      const indexPath = path.join(qmdPath, 'index/main-index.json');
      let status = { initialized: false, totalMemories: 0 };
      try {
        if (fs.existsSync(indexPath)) {
          const indexData = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
          status = {
            initialized: true,
            totalMemories: indexData.count || 0,
            lastUpdated: indexData.lastUpdated || null
          };
        }
      } catch (e) {
        status.error = e.message;
      }
      return jsonResponse(res, { success: true, ...status });
    }

    if (url.pathname === '/api/memory/session' && req.method === 'POST') {
      try {
        const memoryData = await parseRequestBody(req);
        const sessionMemoryPath = '/mnt/mep/mgchat/storage/memory/sessions';
        if (!fs.existsSync(sessionMemoryPath)) {
          fs.mkdirSync(sessionMemoryPath, { recursive: true });
        }
        const sessionFile = path.join(sessionMemoryPath, `${memoryData.sessionId}.json`);
        fs.writeFileSync(sessionFile, JSON.stringify(memoryData, null, 2));
        return successResponse(res, {});
      } catch (e) {
        log('ERROR', '保存会话记忆失败', { error: e.message });
        return errorResponse(res, e.message, 500);
      }
    }

    if (url.pathname === '/api/memory/session' && req.method === 'GET') {
      const sessionId = url.searchParams.get('sessionId');
      const clawId = url.searchParams.get('clawId');
      const agentId = url.searchParams.get('agentId');
      try {
        const sessionMemoryPath = '/mnt/mep/mgchat/storage/memory/sessions';
        const sessions = [];
        if (fs.existsSync(sessionMemoryPath)) {
          const files = fs.readdirSync(sessionMemoryPath).filter(f => f.endsWith('.json'));
          for (const file of files) {
            try {
              const data = JSON.parse(fs.readFileSync(path.join(sessionMemoryPath, file), 'utf8'));
              if (!sessionId && !clawId && !agentId) {
                sessions.push(data);
              } else if (sessionId && data.sessionId === sessionId) {
                sessions.push(data);
              } else if (clawId && data.clawId === clawId) {
                if (!agentId || data.agentId === agentId) {
                  sessions.push(data);
                }
              }
            } catch (e) {}
          }
        }
        sessions.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
        return jsonResponse(res, { success: true, sessions });
      } catch (e) {
        return errorResponse(res, e.message, 500);
      }
    }

    if (url.pathname === '/api/viking/context' && req.method === 'GET') {
      const agentId = url.searchParams.get('agentId');
      const clawId = url.searchParams.get('clawId');
      const sessionId = url.searchParams.get('sessionId');
      const level = url.searchParams.get('level');
      if (!agentId || !clawId) {
        return errorResponse(res, 'Missing agentId or clawId', 400);
      }
      try {
        const viking = global.openViking;
        if (!viking) {
          return errorResponse(res, 'OpenViking not initialized', 500);
        }
        const agentPath = viking.getAgentPath(agentId, clawId);
        let result = {};
        if (level === 'full') {
          result = await viking.getFullContext(agentPath);
        } else {
          result = await viking.getContext(agentPath, { sessionId, level });
        }
        return jsonResponse(res, { success: true, ...result });
      } catch (e) {
        return errorResponse(res, e.message, 500);
      }
    }

    if (url.pathname === '/api/viking/sessions' && req.method === 'GET') {
      const agentId = url.searchParams.get('agentId');
      const clawId = url.searchParams.get('clawId');
      if (!agentId || !clawId) {
        return errorResponse(res, 'Missing agentId or clawId', 400);
      }
      try {
        const viking = global.openViking;
        if (!viking) {
          return errorResponse(res, 'OpenViking not initialized', 500);
        }
        const agentPath = viking.getAgentPath(agentId, clawId);
        const allSessions = await viking.getSessions(agentPath);
        // 过滤匹配当前 clawId 和 agentId 的会话
        const sessions = allSessions.filter(s => s.clawId === clawId && s.agentId === agentId);
        return jsonResponse(res, { success: true, sessions });
      } catch (e) {
        return errorResponse(res, e.message, 500);
      }
    }

    if (url.pathname === '/api/viking/context-preview' && req.method === 'GET') {
      const agentId = url.searchParams.get('agentId');
      const clawId = url.searchParams.get('clawId');
      if (!agentId || !clawId) {
        return errorResponse(res, 'Missing agentId or clawId', 400);
      }
      try {
        const viking = global.openViking;
        if (!viking) {
          return errorResponse(res, 'OpenViking not initialized', 500);
        }
        const agentPath = viking.getAgentPath(agentId, clawId);
        const context = await viking.getContextPreview(agentPath, clawId, agentId);
        return jsonResponse(res, { success: true, context });
      } catch (e) {
        return errorResponse(res, e.message, 500);
      }
    }

    return false;
  };
}

module.exports = { registerVikingRoutes };
