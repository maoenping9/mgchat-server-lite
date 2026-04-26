const { successResponse, errorResponse, jsonResponse, parseRequestBody } = require('../utils/response');
const { log } = require('../utils/logger');
const fs = require('fs');
const path = require('path');

function registerSessionRoutes(options) {
  const { DATA_PATH, groupManager, getHistory } = options;

  return async (req, res, url) => {
    if (url.pathname === '/api/session/routing' && req.method === 'GET') {
      return jsonResponse(res, { success: true, routing: {} });
    }

    if (url.pathname === '/api/session/routing' && req.method === 'POST') {
      try {
        const body = await parseRequestBody(req);
        return successResponse(res, body);
      } catch (e) {
        return errorResponse(res, e.message, 400);
      }
    }

    if (url.pathname === '/api/history' && req.method === 'GET') {
      const clawId = url.searchParams.get('clawId');
      const agentId = url.searchParams.get('agentId');
      const chatId = url.searchParams.get('chatId') || 'default';
      log('DEBUG', `/api/history called: clawId=${clawId}, agentId=${agentId}, chatId=${chatId}`);
      if (clawId && agentId) {
        const history = await getHistory(clawId, agentId, chatId);
        log('DEBUG', `/api/history returns: count=${history.length}`);
        return jsonResponse(res, { success: true, history });
      } else {
        return errorResponse(res, '缺少参数', 400);
      }
    }

    if (url.pathname === '/api/session/new' && req.method === 'POST') {
      try {
        const data = await parseRequestBody(req);
        const clawId = data.clawId;
        const agentId = data.agentId;
        
        if (!clawId || !agentId) {
          return errorResponse(res, '缺少 clawId 或 agentId', 400);
        }
        
        const viking = global.openViking;
        let sessionId = `chat-${Date.now()}`;
        
        if (viking) {
          try {
            const session = await viking.createSession(clawId, agentId);
            sessionId = session.session_id || sessionId;
          } catch (e) {
            console.error('[OpenVikingClient] 创建会话失败:', e.message);
          }
        }
        
        const privateDir = path.join(DATA_PATH, 'private', clawId, agentId);
        if (!fs.existsSync(privateDir)) {
          fs.mkdirSync(privateDir, { recursive: true });
        }
        
        const sessionFile = path.join(privateDir, `${sessionId}.json`);
        fs.writeFileSync(sessionFile, JSON.stringify({
          messages: [],
          metadata: {
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString()
          }
        }, null, 2));
        
        log('INFO', '新建会话', { clawId, agentId, sessionId });
        
        return jsonResponse(res, { 
          success: true, 
          sessionId,
          metadata: {
            createdAt: new Date().toISOString()
          }
        });
      } catch (err) {
        log('ERROR', '新建会话失败', { error: err.message });
        return errorResponse(res, err.message, 500);
      }
    }

    if (url.pathname.match(/^\/api\/session\/[^\/]+\/[^\/]+\/[^\/]+$/) && req.method === 'DELETE') {
      const parts = url.pathname.split('/');
      const clawId = parts[3];
      const agentId = parts[4];
      const chatId = parts[5];
      
      try {
        const sessionFile = path.join(DATA_PATH, 'private', clawId, agentId, `${chatId}.json`);
        if (fs.existsSync(sessionFile)) {
          fs.unlinkSync(sessionFile);
        }
        
        const viking = global.openViking;
        if (viking) {
          try {
            await viking.deleteSession(chatId);
          } catch (e) {}
        }
        
        log('INFO', '删除会话', { clawId, agentId, chatId });
        
        return jsonResponse(res, { success: true });
      } catch (err) {
        log('ERROR', '删除会话失败', { error: err.message });
        return errorResponse(res, err.message, 500);
      }
    }

    if (url.pathname === '/api/histories' && req.method === 'GET') {
      const clawId = url.searchParams.get('clawId');
      const agentId = url.searchParams.get('agentId');
      if (!clawId || !agentId) {
        return errorResponse(res, '缺少参数', 400);
      }
      const result = {};
      try {
        const privateDir = path.join(DATA_PATH, 'private', clawId, agentId);
        if (fs.existsSync(privateDir)) {
          const files = fs.readdirSync(privateDir).filter(f => f.endsWith('.json'));
          for (const file of files) {
            const chatId = file.replace('.json', '');
            try {
              const chatData = groupManager.loadPrivateHistory(clawId, agentId, chatId);
              if (chatData.messages && chatData.messages.length > 0) {
                result[chatId] = {
                  messages: chatData.messages,
                  timestamp: chatData.metadata?.updatedAt || chatData.messages[chatData.messages.length - 1]?.timestamp,
                  metadata: chatData.metadata
                };
              }
            } catch (e) {
              log('WARN', `加载历史文件失败: ${file}`, { error: e.message });
            }
          }
        }
      } catch (err) {
        log('ERROR', `读取历史目录失败`, { error: err.message });
      }
      return jsonResponse(res, result);
    }

    if (url.pathname.match(/^\/api\/history\/[^\/]+\/[^\/]+\/[^\/]+$/) && req.method === 'GET') {
      const parts = url.pathname.split('/');
      const clawId = parts[3];
      const agentId = parts[4];
      const chatId = parts[5];
      log('DEBUG', `/api/history/:clawId/:agentId/:chatId called: ${clawId}/${agentId}/${chatId}`);
      try {
        const viking = global.openViking;
        if (viking && chatId) {
          try {
            // 如果 chatId 已经是完整的会话 ID 格式，直接使用；否则构建完整 ID
            let sessionId = chatId;
            if (chatId === 'default') {
              sessionId = `default-${clawId}-${agentId}`;
            } else if (!chatId.startsWith('default-')) {
              // 其他自定义会话 ID，尝试直接使用
              sessionId = chatId;
            }
            
            const sessionUri = `viking://session/${sessionId}`;
            const content = await viking.readContent(sessionUri + '/messages.jsonl');
            log('DEBUG', `/api/history/: 返回: content length=${content ? content.length : 0}`);
            
            if (content && content.trim()) {
              const lines = content.trim().split('\n');
              const messages = lines.map(line => {
                try {
                  const msg = JSON.parse(line);
                  return {
                    role: msg.role,
                    content: msg.content || (msg.parts && msg.parts.map(p => p.text).join('')) || '',
                    timestamp: msg.created_at ? new Date(msg.created_at).getTime() : Date.now()
                  };
                } catch {
                  return null;
                }
              }).filter(Boolean);
              
              return jsonResponse(res, { success: true, messages });
            }
          } catch (e) {
            log('WARN', `从VK获取历史失败，回退到本地`, { error: e.message });
          }
        }
        const chatData = groupManager.loadPrivateHistory(clawId, agentId, chatId);
        return jsonResponse(res, { success: true, messages: chatData.messages || [], metadata: chatData.metadata });
      } catch (err) {
        return errorResponse(res, err.message, 500);
      }
    }

    return false;
  };
}

module.exports = { registerSessionRoutes };
