const http = require('http');
const https = require('https');
const { URL } = require('url');

class WebSearchProvider {
  constructor(options = {}) {
    this.searxngUrl = options.searxngUrl || process.env.SEARXNG_URL || 'http://localhost:8888';
    this.timeout = options.timeout || 10000;
    this.maxResults = options.maxResults || 10;
    this.userAgent = options.userAgent || 'MGChat-Agent/1.0';
    this.enabled = options.enabled !== false;
  }

  async search(query, options = {}) {
    if (!this.enabled) {
      return { success: false, error: 'Web search is disabled', results: [] };
    }

    const {
      engines = [],
      categories = [],
      maxResults = this.maxResults,
      format = 'json'
    } = options;

    try {
      const searchUrl = new URL('/search', this.searxngUrl);
      searchUrl.searchParams.set('q', query);
      searchUrl.searchParams.set('format', format);
      
      if (engines.length > 0) {
        searchUrl.searchParams.set('engines', engines.join(','));
      }
      if (categories.length > 0) {
        searchUrl.searchParams.set('categories', categories.join(','));
      }
      if (maxResults) {
        searchUrl.searchParams.set('num', maxResults.toString());
      }

      const response = await this._fetch(searchUrl.toString());
      
      if (format === 'json') {
        return this._parseJsonResults(response, query);
      }
      
      return { success: true, query, raw: response };
    } catch (error) {
      console.error('[WebSearch] Search failed:', error.message);
      return { success: false, error: error.message, query, results: [] };
    }
  }

  async _fetch(url) {
    return new Promise((resolve, reject) => {
      const parsedUrl = new URL(url);
      const client = parsedUrl.protocol === 'https:' ? https : http;
      
      const timeoutId = setTimeout(() => {
        reject(new Error('Request timeout'));
      }, this.timeout);

      const req = client.request({
        hostname: parsedUrl.hostname,
        port: parsedUrl.port || (parsedUrl.protocol === 'https:' ? 443 : 80),
        path: parsedUrl.pathname + parsedUrl.search,
        method: 'GET',
        headers: {
          'User-Agent': this.userAgent,
          'Accept': 'application/json, text/html'
        }
      }, (res) => {
        clearTimeout(timeoutId);
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve(data);
          } else {
            reject(new Error(`HTTP ${res.statusCode}: ${data.substring(0, 200)}`));
          }
        });
      });

      req.on('error', (err) => {
        clearTimeout(timeoutId);
        reject(err);
      });

      req.end();
    });
  }

  _parseJsonResults(response, query) {
    try {
      const data = JSON.parse(response);
      const results = (data.results || []).map(item => ({
        title: item.title || '',
        url: item.url || '',
        snippet: item.content || item.snippet || '',
        engine: item.engine || 'unknown',
        publishedDate: item.publishedDate || null,
        thumbnail: item.thumbnail || null
      }));

      return {
        success: true,
        query,
        results,
        total: results.length,
        engines: data.engines || [],
        suggestions: data.suggestions || []
      };
    } catch (error) {
      console.error('[WebSearch] Parse error:', error.message);
      return { success: false, error: 'Failed to parse results', query, results: [] };
    }
  }

  async fetch(url, options = {}) {
    if (!this.enabled) {
      return { success: false, error: 'Web fetch is disabled' };
    }

    const { timeout = this.timeout, selector } = options;

    try {
      const response = await this._fetch(url);
      
      if (selector) {
        const extracted = this._extractContent(response, selector);
        return { success: true, url, content: extracted };
      }
      
      return { success: true, url, content: response };
    } catch (error) {
      console.error('[WebSearch] Fetch failed:', error.message);
      return { success: false, error: error.message, url };
    }
  }

  _extractContent(html, selector) {
    const results = [];
    const regex = new RegExp(`<${selector}[^>]*>([\\s\\S]*?)<\\/${selector}>`, 'gi');
    let match;
    
    while ((match = regex.exec(html)) !== null) {
      results.push(this._cleanHtml(match[1]));
    }
    
    return results.length === 1 ? results[0] : results;
  }

  _cleanHtml(html) {
    return html
      .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  async searchAndFetch(query, options = {}) {
    const searchResults = await this.search(query, options);
    
    if (!searchResults.success || searchResults.results.length === 0) {
      return searchResults;
    }

    const fetchPromises = searchResults.results
      .slice(0, options.fetchLimit || 3)
      .map(async (result) => {
        try {
          const fetched = await this.fetch(result.url, { selector: options.selector });
          return { ...result, fetched };
        } catch (error) {
          return { ...result, fetchError: error.message };
        }
      });

    const fetchedResults = await Promise.all(fetchPromises);
    
    return {
      ...searchResults,
      results: fetchedResults
    };
  }

  async news(query, options = {}) {
    return this.search(query, {
      ...options,
      categories: ['news', 'general'],
      engines: ['google news', 'bing news']
    });
  }

  async images(query, options = {}) {
    return this.search(query, {
      ...options,
      categories: ['images']
    });
  }

  async videos(query, options = {}) {
    return this.search(query, {
      ...options,
      categories: ['videos']
    });
  }

  async academic(query, options = {}) {
    return this.search(query, {
      ...options,
      engines: ['google scholar', 'duckduckgo', 'wikipedia']
    });
  }

  async code(query, options = {}) {
    return this.search(query, {
      ...options,
      engines: ['github', 'stackoverflow', 'devdocs']
    });
  }

  getStatus() {
    return {
      enabled: this.enabled,
      searxngUrl: this.searxngUrl,
      timeout: this.timeout,
      maxResults: this.maxResults
    };
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    return this;
  }

  setSearxngUrl(url) {
    this.searxngUrl = url;
    return this;
  }
}

module.exports = { WebSearchProvider };
