const { successResponse, errorResponse, jsonResponse, parseRequestBody } = require('../utils/response');
const { log } = require('../utils/logger');

function registerRagRoutes(options) {
  const { ragClient } = options;

  return async (req, res, url) => {
    if (url.pathname === '/api/rag/query' && req.method === 'POST') {
      try {
        const { query, mode } = await parseRequestBody(req);
        log('INFO', `[RAG] 收到查询: ${query.substring(0, 50)}...`);
        const result = await ragClient.query(query, mode || 'mix');
        return jsonResponse(res, { success: true, ...result });
      } catch (err) {
        log('ERROR', 'RAG 查询失败', { error: err.message });
        return errorResponse(res, err.message, 500);
      }
    }

    if (url.pathname === '/api/rag/documents' && req.method === 'GET') {
      try {
        const result = await ragClient.listDocuments();
        return jsonResponse(res, result);
      } catch (err) {
        log('ERROR', '获取 RAG 文档列表失败', { error: err.message });
        return errorResponse(res, err.message, 500);
      }
    }

    if (url.pathname === '/api/rag/documents' && req.method === 'POST') {
      try {
        const { filePath, docId } = await parseRequestBody(req);
        const result = await ragClient.addDocument(filePath, docId);
        return jsonResponse(res, result);
      } catch (err) {
        log('ERROR', 'RAG 添加文档失败', { error: err.message });
        return errorResponse(res, err.message, 500);
      }
    }

    if (url.pathname.startsWith('/api/rag/documents/') && req.method === 'DELETE') {
      const docId = url.pathname.split('/').pop();
      try {
        const result = await ragClient.deleteDocument(docId);
        return jsonResponse(res, result);
      } catch (err) {
        log('ERROR', 'RAG 删除文档失败', { error: err.message });
        return errorResponse(res, err.message, 500);
      }
    }

    if (url.pathname === '/api/rag/status' && req.method === 'GET') {
      try {
        const result = await ragClient.getStatus();
        return jsonResponse(res, result);
      } catch (err) {
        log('ERROR', '获取 RAG 状态失败', { error: err.message });
        return jsonResponse(res, { status: 'error', error: err.message });
      }
    }

    return false;
  };
}

module.exports = { registerRagRoutes };
