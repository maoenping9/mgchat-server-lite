const fetch = require('node-fetch').default || require('node-fetch');
const evolutionConfig = require('../config/evolution-config');

class ClawFeedClient {
  constructor(config = {}) {
    this.config = { ...evolutionConfig.discovery.news, ...config };
    this.baseUrl = this.config.clawfeedUrl;
    this.enabled = this.config.enabled;
    this.cache = new Map();
    this.lastFetch = 0;
    this.cacheTimeout = this.config.cacheHours * 60 * 60 * 1000 || 6 * 60 * 60 * 1000;
  }

  async fetchWithTimeout(url, options = {}, timeout = 30000) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeout);
    
    try {
      const response = await fetch(url, {
        ...options,
        signal: controller.signal
      });
      clearTimeout(timeoutId);
      return response;
    } catch (error) {
      clearTimeout(timeoutId);
      throw error;
    }
  }

  async getDigests(options = {}) {
    if (!this.enabled) {
      console.warn('[ClawFeedClient] ClawFeed integration disabled');
      return [];
    }

    const cacheKey = `digests_${JSON.stringify(options)}`;
    const cached = this.cache.get(cacheKey);
    
    if (cached && Date.now() - cached.timestamp < this.cacheTimeout) {
      return cached.data;
    }

    try {
      const url = `${this.baseUrl}/api/digests`;
      const response = await this.fetchWithTimeout(url);
      
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }

      const data = await response.json();
      const digests = data.digests || data || [];
      
      this.cache.set(cacheKey, {
        data: digests,
        timestamp: Date.now()
      });

      return digests;
    } catch (error) {
      console.error('[ClawFeedClient] Failed to fetch digests:', error.message);
      return cached?.data || [];
    }
  }

  async getTrending(options = {}) {
    if (!this.enabled) {
      return [];
    }

    try {
      const url = `${this.baseUrl}/api/trending`;
      const response = await this.fetchWithTimeout(url);
      
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const data = await response.json();
      return data.items || data || [];
    } catch (error) {
      console.error('[ClawFeedClient] Failed to fetch trending:', error.message);
      return [];
    }
  }

  async searchNews(query, options = {}) {
    if (!this.enabled) {
      return [];
    }

    try {
      const params = new URLSearchParams({ q: query, ...options });
      const url = `${this.baseUrl}/api/search?${params}`;
      const response = await this.fetchWithTimeout(url);
      
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const data = await response.json();
      return data.results || data || [];
    } catch (error) {
      console.error('[ClawFeedClient] Failed to search news:', error.message);
      return [];
    }
  }

  extractEvolutionDirections(digests) {
    const directions = [];
    const keywords = ['AI', 'LLM', 'agent', 'automation', 'GPT', 'model', 'framework', 'tool', 'library'];

    for (const digest of digests) {
      const title = digest.title || digest.headline || '';
      const content = digest.summary || digest.content || digest.description || '';
      const source = digest.source || digest.feed || 'ClawFeed';
      const url = digest.url || digest.link || '';

      const relevanceScore = this.calculateRelevance(title + ' ' + content, keywords);
      
      if (relevanceScore > 0.3) {
        const category = this.classifyDirection(title, content);
        
        directions.push({
          id: `news_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
          title: title,
          description: content.substring(0, 500),
          source: source,
          url: url,
          category: category,
          relevanceScore: relevanceScore,
          createdAt: new Date().toISOString(),
          type: 'news'
        });
      }
    }

    return directions.sort((a, b) => b.relevanceScore - a.relevanceScore)
      .slice(0, this.config.maxResults);
  }

  calculateRelevance(text, keywords) {
    if (!text) return 0;
    
    const lowerText = text.toLowerCase();
    let matchCount = 0;
    
    for (const keyword of keywords) {
      if (lowerText.includes(keyword.toLowerCase())) {
        matchCount++;
      }
    }

    return matchCount / keywords.length;
  }

  classifyDirection(title, content) {
    const text = (title + ' ' + content).toLowerCase();
    
    if (text.includes('agent') || text.includes('智能体') || text.includes('assistant')) {
      return 'new_agent';
    }
    if (text.includes('framework') || text.includes('library') || text.includes('tool') || text.includes('工具')) {
      return 'new_software';
    }
    if (text.includes('optimize') || text.includes('performance') || text.includes('优化') || text.includes('提升')) {
      return 'optimization';
    }
    if (text.includes('experiment') || text.includes('train') || text.includes('model') || text.includes('实验')) {
      return 'experiment';
    }
    
    return 'article';
  }

  async getHealthStatus() {
    try {
      const response = await this.fetchWithTimeout(`${this.baseUrl}/health`, {}, 5000);
      return response.ok;
    } catch {
      return false;
    }
  }
}

module.exports = { ClawFeedClient };
