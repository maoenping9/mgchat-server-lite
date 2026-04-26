const { CodeSearchEngine } = require('../code-search-engine');

let codeSearchEngine = null;

function registerCodeSearchRoutes(options) {
  const { log, codeSearchEngine: injectedEngine } = options;
  
  codeSearchEngine = injectedEngine || new CodeSearchEngine({
    rootPath: process.env.CODE_SEARCH_ROOT || '/mnt/mep/mgchat',
    maxFileSize: parseInt(process.env.CODE_SEARCH_MAX_FILE_SIZE) || 1024 * 1024,
    maxResults: parseInt(process.env.CODE_SEARCH_MAX_RESULTS) || 50
  });

  if (!injectedEngine) {
    codeSearchEngine.init().then(() => {
      console.log('[CodeSearch] 搜索引擎初始化完成');
    }).catch(err => {
      console.error('[CodeSearch] 搜索引擎初始化失败:', err.message);
    });
  }

  return async (req, res, url) => {
    const pathname = url.pathname;

    if (pathname === '/api/code/search' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
      }
      
      try {
        const { query, scope, filePattern, caseSensitive, regex, contextLines, maxResults } = JSON.parse(body);
        
        if (!query) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Query is required' }));
          return true;
        }

        const results = await codeSearchEngine.search(query, {
          scope,
          filePattern,
          caseSensitive,
          regex,
          contextLines: contextLines || 3,
          maxResults: maxResults || 50
        });

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(results));
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
      return true;
    }

    if (pathname === '/api/code/semantic' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
      }
      
      try {
        const { query, scope, maxResults } = JSON.parse(body);
        
        if (!query) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Query is required' }));
          return true;
        }

        const results = await codeSearchEngine.semanticSearch(query, {
          scope,
          maxResults: maxResults || 50
        });

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(results));
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
      return true;
    }

    if (pathname === '/api/code/index' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
      }
      
      try {
        const { rootPath, force } = JSON.parse(body);
        
        if (force) {
          codeSearchEngine.clearIndex();
        }

        const result = await codeSearchEngine.indexCodebase(rootPath || codeSearchEngine.rootPath);

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, ...result }));
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
      return true;
    }

    if (pathname.startsWith('/api/code/context')) {
      const urlParams = new URL(url.href).searchParams;
      const filePath = urlParams.get('path');
      const lineStr = urlParams.get('line');
      
      if (!filePath) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'path parameter is required' }));
        return true;
      }

      try {
        const lineRange = lineStr ? parseInt(lineStr) : null;
        const result = await codeSearchEngine.getFileContext(filePath, lineRange);
        
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
      return true;
    }

    if (pathname === '/api/code/structure' && req.method === 'GET') {
      const urlParams = new URL(url.href).searchParams;
      const filePath = urlParams.get('path');
      
      if (!filePath) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'path parameter is required' }));
        return true;
      }

      try {
        const result = await codeSearchEngine.getStructure(filePath);
        
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
      return true;
    }

    if (pathname === '/api/code/references' && req.method === 'GET') {
      const urlParams = new URL(url.href).searchParams;
      const symbol = urlParams.get('symbol');
      
      if (!symbol) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'symbol parameter is required' }));
        return true;
      }

      try {
        const result = await codeSearchEngine.findReferences(symbol);
        
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
      } catch (e) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: e.message }));
      }
      return true;
    }

    if (pathname === '/api/code/stats' && req.method === 'GET') {
      const stats = codeSearchEngine.getStats();
      
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(stats));
      return true;
    }

    if (pathname === '/api/code/index' && req.method === 'DELETE') {
      codeSearchEngine.clearIndex();
      
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, message: 'Index cleared' }));
      return true;
    }

    return false;
  };
}

module.exports = { registerCodeSearchRoutes };
