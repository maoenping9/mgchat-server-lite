const { successResponse, errorResponse, jsonResponse } = require('../utils/response');
const { log } = require('../utils/logger');

let memoryBridge = null;

function getMemoryBridge() {
  if (!memoryBridge) {
    try {
      const { MemoryBridge } = require('../memory-bridge/index.js');
      memoryBridge = new MemoryBridge();
      memoryBridge.init().catch(err => {
        log('ERROR', '[MemoryBridgeAPI] Init error: ' + err.message);
      });
    } catch (error) {
      log('ERROR', '[MemoryBridgeAPI] Create error: ' + error.message);
      return null;
    }
  }
  return memoryBridge;
}

function registerMemoryBridgeRoutes(options) {
  return async (req, res, url) => {
    if (url.pathname === '/api/memory/health' && req.method === 'GET') {
      try {
        const bridge = getMemoryBridge();
        const health = bridge ? bridge.getHealth() : {};
        
        return jsonResponse(res, {
          success: true,
          health,
          initialized: bridge?.initialized || false,
          timestamp: new Date().toISOString()
        });
      } catch (error) {
        log('ERROR', '[MemoryBridgeAPI] Health error: ' + error.message);
        return jsonResponse(res, {
          success: true,
          health: {},
          initialized: false,
          error: error.message,
          timestamp: new Date().toISOString()
        });
      }
    }

    if (url.pathname === '/api/memory/extract' && req.method === 'POST') {
      try {
        let body = '';
        for await (const chunk of req) body += chunk;
        const { sessionId, messages, options: extractOptions = {} } = JSON.parse(body);
        
        if (!messages || !Array.isArray(messages) || messages.length === 0) {
          return errorResponse(res, 'Messages array is required', 400);
        }
        
        const bridge = getMemoryBridge();
        if (!bridge) {
          return errorResponse(res, 'Memory bridge not available', 503);
        }
        
        const memories = await bridge.extractMemories(sessionId, messages, extractOptions);
        
        return jsonResponse(res, {
          success: true,
          memories,
          stats: {
            extracted: memories.length,
            timestamp: new Date().toISOString()
          }
        });
      } catch (error) {
        log('ERROR', '[MemoryBridgeAPI] Extract error: ' + error.message);
        return errorResponse(res, error.message, 500);
      }
    }

    if (url.pathname === '/api/memory/search' && req.method === 'POST') {
      try {
        let body = '';
        for await (const chunk of req) body += chunk;
        const { query, options: searchOptions = {} } = JSON.parse(body);
        
        if (!query) {
          return errorResponse(res, 'Query is required', 400);
        }
        
        const bridge = getMemoryBridge();
        if (!bridge) {
          return errorResponse(res, 'Memory bridge not available', 503);
        }
        
        const startTime = Date.now();
        const results = await bridge.searchMemories(query, searchOptions);
        const latency = Date.now() - startTime;
        
        return jsonResponse(res, {
          success: true,
          results,
          stats: {
            count: results.length,
            latencyMs: latency,
            timestamp: new Date().toISOString()
          }
        });
      } catch (error) {
        log('ERROR', '[MemoryBridgeAPI] Search error: ' + error.message);
        return errorResponse(res, error.message, 500);
      }
    }

    if (url.pathname === '/api/memory/store' && req.method === 'POST') {
      try {
        let body = '';
        for await (const chunk of req) body += chunk;
        const { memory, options: storeOptions = {} } = JSON.parse(body);
        
        if (!memory || !memory.content) {
          return errorResponse(res, 'Memory content is required', 400);
        }
        
        const bridge = getMemoryBridge();
        if (!bridge) {
          return errorResponse(res, 'Memory bridge not available', 503);
        }
        
        const result = await bridge.storeMemory(memory, storeOptions);
        
        return jsonResponse(res, {
          success: true,
          result,
          timestamp: new Date().toISOString()
        });
      } catch (error) {
        log('ERROR', '[MemoryBridgeAPI] Store error: ' + error.message);
        return errorResponse(res, error.message, 500);
      }
    }

    if (url.pathname === '/api/memory/stats' && req.method === 'GET') {
      try {
        const bridge = getMemoryBridge();
        if (!bridge) {
          return errorResponse(res, 'Memory bridge not available', 503);
        }
        
        const stats = await bridge.getStats();
        
        return jsonResponse(res, {
          success: true,
          stats,
          timestamp: new Date().toISOString()
        });
      } catch (error) {
        log('ERROR', '[MemoryBridgeAPI] Stats error: ' + error.message);
        return errorResponse(res, error.message, 500);
      }
    }

    return false;
  };
}

module.exports = { registerMemoryBridgeRoutes };
