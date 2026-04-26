const http = require('http');
const https = require('https');

class SearchRouter {
  constructor(options = {}) {
    this.searxngUrl = options.searxngUrl || process.env.SEARXNG_URL || 'http://localhost:8888';
    this.searchPath = '/search';
    this.timeout = parseInt(options.timeout) || 30000;
  }

  async checkStatus() {
    return new Promise((resolve) => {
      const urlObj = new URL(this.searxngUrl);
      const protocol = urlObj.protocol === 'https:' ? https : http;

      const req = protocol.get(this.searxngUrl, { timeout: 5000 }, (res) => {
        resolve({
          available: true,
          status: res.statusCode,
          url: this.searxngUrl
        });
      });

      req.on('error', (err) => {
        resolve({
          available: false,
          error: err.message,
          url: this.searxngUrl
        });
      });

      req.on('timeout', () => {
        req.destroy();
        resolve({
          available: false,
          error: 'Connection timeout',
          url: this.searxngUrl
        });
      });
    });
  }

  async search(query, options = {}) {
    const category = options.category || 'general';
    const limit = parseInt(options.limit) || 10;

    const params = new URLSearchParams({
      q: query,
      format: 'json',
      categories: category,
      engines: options.engines || '',
      pageno: options.pageno || 1,
      lang: options.lang || 'zh-CN'
    });

    const searchUrl = `${this.searxngUrl}${this.searchPath}?${params.toString()}`;

    return new Promise((resolve, reject) => {
      const urlObj = new URL(searchUrl);
      const protocol = urlObj.protocol === 'https:' ? https : http;

      const req = protocol.get(searchUrl, { timeout: this.timeout }, (res) => {
        let data = '';

        res.on('data', (chunk) => { data += chunk; });

        res.on('end', () => {
          try {
            const results = JSON.parse(data);

            const formatted = {
              query,
              category,
              results: (results.results || []).slice(0, limit).map(r => ({
                title: r.title || '',
                url: r.url || r.llyrisurl || '',
                content: r.content || '',
                engine: r.engine || '',
                publishedDate: r.publishedDate || null,
                imgSrc: r.img_src || null
              })),
              total: results.results ? results.results.length : 0,
              number_of_results: results.number_of_results || 0
            };

            resolve({
              success: true,
              query,
              category,
              results: formatted.results,
              total: formatted.total
            });
          } catch (e) {
            reject({
              success: false,
              error: 'Failed to parse search results',
              details: e.message
            });
          }
        });
      });

      req.on('error', (err) => {
        reject({
          success: false,
          error: err.message,
          url: this.searxngUrl
        });
      });

      req.on('timeout', () => {
        req.destroy();
        reject({
          success: false,
          error: 'Search timeout'
        });
      });
    });
  }
}

let searchRouter = null;

function registerSearchRoutes(options) {
  searchRouter = new SearchRouter({
    searxngUrl: process.env.SEARXNG_URL || 'http://localhost:8888'
  });

  return async (req, res, parsedUrl) => {
    const pathname = parsedUrl.pathname;

    if (!pathname.startsWith('/api/search')) {
      return false;
    }

    const path = pathname.replace('/api/search', '');
    const method = req.method;
    const searchParams = new URLSearchParams(parsedUrl.search);

    try {
      if (method === 'GET' && path === '/status') {
        const status = await searchRouter.checkStatus();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(status));
        return true;
      }

      if (method === 'GET' && path === '/query') {
        const query = searchParams.get('q') || searchParams.get('query');
        const category = searchParams.get('category') || 'general';
        const limit = searchParams.get('limit') || '10';

        if (!query) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'q or query parameter is required' }));
          return true;
        }

        try {
          const results = await searchRouter.search(query, {
            category,
            limit: parseInt(limit)
          });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(results));
        } catch (error) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(error));
        }
        return true;
      }

      if (method === 'GET' && path === '/categories') {
        const categories = [
          { id: 'general', name: '综合', icon: '🌐' },
          { id: 'news', name: '新闻', icon: '📰' },
          { id: 'science', name: '科学', icon: '🔬' },
          { id: 'images', name: '图片', icon: '🖼️' },
          { id: 'videos', name: '视频', icon: '🎬' },
          { id: 'files', name: '文件', icon: '📄' },
          { id: 'music', name: '音乐', icon: '🎵' },
          { id: 'it', name: 'IT/技术', icon: '💻' },
          { id: 'map', name: '地图', icon: '🗺️' },
          { id: 'social media', name: '社交媒体', icon: '📱' }
        ];
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, categories }));
        return true;
      }

      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found' }));
      return true;

    } catch (error) {
      console.error('[SearchRoutes] Error:', error);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: error.message }));
      return true;
    }
  };
}

module.exports = { registerSearchRoutes };