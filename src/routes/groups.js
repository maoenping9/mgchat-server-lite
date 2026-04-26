const { successResponse, errorResponse, jsonResponse, parseRequestBody } = require('../utils/response');
const { log } = require('../utils/logger');

function registerGroupsRoutes(options) {
  const { groupManager, gatewayClients } = options;

  return async (req, res, url) => {
    if (url.pathname === '/api/groups' && req.method === 'GET') {
      return jsonResponse(res, { groups: groupManager.getAllGroups() });
    }

    if (url.pathname === '/api/groups' && req.method === 'POST') {
      try {
        const data = await parseRequestBody(req);
        const group = groupManager.createGroup(data);
        return jsonResponse(res, { success: true, group });
      } catch (e) {
        return errorResponse(res, e.message, 400);
      }
    }

    if (url.pathname.match(/^\/api\/groups\/[^\/]+$/) && req.method === 'GET') {
      const groupId = url.pathname.split('/')[3];
      const group = groupManager.getGroup(groupId);
      if (!group) {
        res.writeHead(404);
        return res.end('{}');
      }
      return jsonResponse(res, group);
    }

    if (url.pathname.match(/^\/api\/groups\/[^\/]+$/) && req.method === 'PUT') {
      const groupId = url.pathname.split('/')[3];
      try {
        const data = await parseRequestBody(req);
        const group = groupManager.getGroup(groupId);
        if (!group) {
          res.writeHead(404);
          return res.end('{}');
        }
        if (data.name) group.name = data.name;
        if (data.members) group.members = data.members;
        if (data.settings) group.settings = { ...group.settings, ...data.settings };
        groupManager.groups.set(groupId, group);
        groupManager.saveGroup(groupId);
        return jsonResponse(res, group);
      } catch (e) {
        return errorResponse(res, e.message, 400);
      }
    }

    if (url.pathname.match(/^\/api\/groups\/[^\/]+$/) && req.method === 'DELETE') {
      const groupId = url.pathname.split('/')[3];
      groupManager.deleteGroup(groupId);
      res.writeHead(200);
      return res.end('{}');
    }

    if (url.pathname.match(/^\/api\/groups\/[^\/]+\/history$/) && req.method === 'GET') {
      const groupId = url.pathname.split('/')[3];
      const topicId = url.searchParams.get('topicId');
      let history;
      if (topicId && topicId !== 'main') {
        history = groupManager.getTopicHistory(groupId, topicId);
      } else {
        history = groupManager.getHistory(groupId);
      }
      return jsonResponse(res, history);
    }

    if (url.pathname.match(/^\/api\/groups\/[^\/]+\/topics$/) && req.method === 'GET') {
      const groupId = url.pathname.split('/')[3];
      const topics = groupManager.getTopics(groupId);
      return jsonResponse(res, { success: true, topics });
    }

    if (url.pathname.match(/^\/api\/groups\/[^\/]+\/topics$/) && req.method === 'POST') {
      const groupId = url.pathname.split('/')[3];
      try {
        const data = await parseRequestBody(req);
        const topic = groupManager.createTopic(groupId, data);
        if (!topic) {
          return errorResponse(res, '群聊不存在', 404);
        }
        return jsonResponse(res, { success: true, topic });
      } catch (e) {
        return errorResponse(res, e.message, 400);
      }
    }

    return false;
  };
}

module.exports = { registerGroupsRoutes };
