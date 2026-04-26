const { successResponse, errorResponse, jsonResponse } = require('../utils/response');
const { log } = require('../utils/logger');

function registerNotificationRoutes(options) {
  const { notificationCenter, eventBus, agentStateManager } = options;

  return async (req, res, url) => {
    if (url.pathname === '/api/notifications' && req.method === 'GET') {
      const notifications = notificationCenter.getHistory({
        limit: parseInt(url.searchParams.get('limit') || '50'),
        type: url.searchParams.get('type'),
        unreadOnly: url.searchParams.get('unread') === 'true'
      });
      return jsonResponse(res, { success: true, notifications, stats: notificationCenter.getStats() });
    }

    if (url.pathname === '/api/events/stream' && req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no'
      });

      const lastEventId = parseInt(req.headers['last-event-id'] || '0', 10);

      if (agentStateManager.store && lastEventId > 0) {
        try {
          const events = agentStateManager.store.getEventsAfter(lastEventId, 100);
          for (const evt of events) {
            res.write(`id: ${evt.id}\n`);
            res.write(`event: ${evt.type}\n`);
            res.write(`data: ${JSON.stringify(evt.event)}\n\n`);
          }
        } catch (e) {
          console.error('[SSE] 回放事件失败:', e.message);
        }
      }

      const handler = (event) => {
        try {
          const eventId = Date.now();
          res.write(`id: ${eventId}\n`);
          res.write(`event: ${event.type || 'message'}\n`);
          res.write(`data: ${JSON.stringify(event)}\n\n`);
        } catch (e) {
          console.error('[SSE] 发送事件失败:', e.message);
        }
      };

      eventBus.on('event', handler);

      const heartbeat = setInterval(() => {
        try {
          res.write(': heartbeat\n\n');
        } catch (e) {
          clearInterval(heartbeat);
        }
      }, 15000);

      req.on('close', () => {
        eventBus.off('event', handler);
        clearInterval(heartbeat);
      });
      return true;
    }

    if (url.pathname === '/api/events/replay' && req.method === 'GET') {
      const lastId = parseInt(url.searchParams.get('lastId') || '0', 10);
      const limit = parseInt(url.searchParams.get('limit') || '100', 10);

      if (!agentStateManager.store) {
        return jsonResponse(res, { success: false, error: 'SQLite not available' });
      }

      try {
        const events = agentStateManager.store.getEventsAfter(lastId, limit);
        return jsonResponse(res, { success: true, events });
      } catch (e) {
        return jsonResponse(res, { success: false, error: e.message });
      }
    }

    return false;
  };
}

module.exports = { registerNotificationRoutes };
