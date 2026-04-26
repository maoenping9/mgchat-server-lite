const fetch = globalThis.fetch || require('node-fetch').default || require('node-fetch');
const fs = require('fs');
const path = require('path');
const FormData = require('form-data');

const DEFAULT_BASE_URL = 'https://open-space.cloud/api/v1';

class CloudCommunityClient {
  constructor(config = {}) {
    this.baseUrl = config.baseUrl || DEFAULT_BASE_URL;
    this.apiKey = config.apiKey || process.env.OPENSPACE_API_KEY || '';
    this.timeout = config.timeout || 30000;
    this.enabled = !!this.apiKey;
    this.cache = new Map();
    this.cacheTTL = 5 * 60 * 1000;
  }

  isEnabled() {
    return this.enabled;
  }

  setApiKey(apiKey) {
    this.apiKey = apiKey;
    this.enabled = !!apiKey;
  }

  async _request(method, endpoint, body = null, extraHeaders = {}) {
    if (!this.enabled) {
      return { success: false, error: '云端社区未配置 API Key' };
    }

    const url = `${this.baseUrl}${endpoint}`;
    const options = {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': this.apiKey,
        'User-Agent': 'OpenSpace-Client/1.0',
        ...extraHeaders
      }
    };

    if (body && !(body instanceof FormData)) {
      options.body = JSON.stringify(body);
    } else if (body instanceof FormData) {
      options.body = body;
      delete options.headers['Content-Type'];
    }

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), this.timeout);
      
      const response = await fetch(url, {
        ...options,
        signal: controller.signal
      });
      
      clearTimeout(timeoutId);
      
      if (!response.ok) {
        const errorText = await response.text();
        return {
          success: false,
          error: `API 错误: ${response.status} - ${errorText}`,
          status: response.status
        };
      }

      const contentType = response.headers.get('content-type') || '';
      
      if (contentType.includes('application/json')) {
        const data = await response.json();
        return { success: true, data };
      } else if (contentType.includes('application/zip') || contentType.includes('application/octet-stream')) {
        const buffer = await response.arrayBuffer();
        return { success: true, data: Buffer.from(buffer) };
      } else {
        const text = await response.text();
        return { success: true, data: text };
      }
    } catch (error) {
      if (error.name === 'AbortError') {
        return { success: false, error: '请求超时' };
      }
      return {
        success: false,
        error: `请求失败: ${error.message}`
      };
    }
  }

  async fetchMetadata(options = {}) {
    const cacheKey = `metadata:${JSON.stringify(options)}`;
    const cached = this._getCache(cacheKey);
    if (cached) {
      return cached;
    }

    const params = new URLSearchParams();
    if (options.includeEmbedding) params.append('include_embedding', 'true');
    if (options.limit) params.append('limit', options.limit.toString());
    
    const result = await this._request('GET', `/records?${params.toString()}`);
    
    if (result.success) {
      this._setCache(cacheKey, result);
    }

    return result;
  }

  async fetchRecord(recordId) {
    const cacheKey = `record:${recordId}`;
    const cached = this._getCache(cacheKey);
    if (cached) {
      return cached;
    }

    const result = await this._request('GET', `/records/${encodeURIComponent(recordId)}`);
    
    if (result.success) {
      this._setCache(cacheKey, result);
    }

    return result;
  }

  async downloadArtifact(recordId) {
    const result = await this._request('GET', `/records/${encodeURIComponent(recordId)}/download`);
    return result;
  }

  async searchSkills(query, options = {}) {
    const cacheKey = `search:${query}:${JSON.stringify(options)}`;
    const cached = this._getCache(cacheKey);
    if (cached) {
      return cached;
    }

    const result = await this.fetchMetadata({
      limit: options.limit || 20
    });

    if (!result.success) {
      return result;
    }

    const records = result.data?.items || result.data?.records || result.data || [];
    if (!Array.isArray(records)) {
      return {
        success: false,
        error: 'API 返回数据格式错误',
        data: result.data
      };
    }
    const queryLower = query.toLowerCase();
    
    const filtered = records.filter(record => {
      const name = (record.name || record.skill_name || '').toLowerCase();
      const desc = (record.description || '').toLowerCase();
      const tags = (record.tags || []).join(' ').toLowerCase();
      
      return name.includes(queryLower) || 
             desc.includes(queryLower) || 
             tags.includes(queryLower);
    });

    const searchResult = {
      success: true,
      data: {
        skills: filtered.map(r => ({
          id: r.id || r.skill_id,
          name: r.name || r.skill_name,
          description: r.description,
          tags: r.tags || [],
          rating: r.rating || 0,
          downloads: r.downloads || 0,
          author: r.author || r.owner_id,
          version: r.version || '1.0.0'
        }))
      }
    };

    this._setCache(cacheKey, searchResult);
    return searchResult;
  }

  async getSkill(skillId) {
    return this.fetchRecord(skillId);
  }

  async downloadSkill(skillId) {
    return this.downloadArtifact(skillId);
  }

  async uploadSkill(skillData) {
    const payload = {
      skill_name: skillData.name,
      description: skillData.description || '',
      visibility: skillData.isPublic !== false ? 'public' : 'private',
      origin: skillData.origin || 'uploaded',
      tags: skillData.tags || [],
      version: skillData.version || '1.0.0'
    };

    const result = await this._request('POST', '/records', payload);
    return result;
  }

  async importSkill(skillId, targetDir) {
    const downloadResult = await this.downloadArtifact(skillId);
    
    if (!downloadResult.success) {
      return downloadResult;
    }

    try {
      if (!fs.existsSync(targetDir)) {
        fs.mkdirSync(targetDir, { recursive: true });
      }

      const AdmZip = require('adm-zip');
      const zip = new AdmZip(downloadResult.data);
      zip.extractAllTo(targetDir, true);

      return {
        success: true,
        path: targetDir
      };
    } catch (error) {
      return {
        success: false,
        error: `解压失败: ${error.message}`
      };
    }
  }

  async getCategories() {
    const cacheKey = 'categories';
    const cached = this._getCache(cacheKey);
    if (cached) {
      return cached;
    }

    const result = await this.fetchMetadata({ limit: 100 });
    
    if (!result.success) {
      return result;
    }

    const records = result.data?.records || result.data || [];
    const categories = new Set();
    
    for (const record of records) {
      if (record.tags) {
        record.tags.forEach(tag => categories.add(tag));
      }
    }

    const categoryResult = {
      success: true,
      data: {
        categories: Array.from(categories).map(c => ({
          id: c,
          name: c,
          count: records.filter(r => r.tags?.includes(c)).length
        }))
      }
    };

    this._setCache(cacheKey, categoryResult, 60 * 60 * 1000);
    return categoryResult;
  }

  async getTrendingSkills(limit = 10) {
    const result = await this.fetchMetadata({ limit: 100 });
    
    if (!result.success) {
      return result;
    }

    const records = result.data?.items || result.data?.records || result.data || [];
    if (!Array.isArray(records)) {
      return { success: false, error: '数据格式错误', data: { skills: [] } };
    }
    
    const sorted = records
      .sort((a, b) => (b.downloads || 0) - (a.downloads || 0))
      .slice(0, limit);

    return {
      success: true,
      data: {
        skills: sorted.map(r => ({
          id: r.id || r.skill_id,
          name: r.name || r.skill_name,
          description: r.description,
          tags: r.tags || [],
          downloads: r.downloads || 0,
          rating: r.rating || 0
        }))
      }
    };
  }

  async getRecentSkills(limit = 10) {
    const result = await this.fetchMetadata({ limit: 100 });
    
    if (!result.success) {
      return result;
    }

    const records = result.data?.items || result.data?.records || result.data || [];
    if (!Array.isArray(records)) {
      return { success: false, error: '数据格式错误', data: { skills: [] } };
    }
    
    const sorted = records
      .sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0))
      .slice(0, limit);

    return {
      success: true,
      data: {
        skills: sorted.map(r => ({
          id: r.id || r.skill_id,
          name: r.name || r.skill_name,
          description: r.description,
          tags: r.tags || [],
          createdAt: r.created_at
        }))
      }
    };
  }

  async rateSkill(skillId, rating, comment = '') {
    const result = await this._request('POST', `/records/${encodeURIComponent(skillId)}/rate`, {
      rating,
      comment
    });

    return result;
  }

  async getUserSkills() {
    const result = await this._request('GET', '/records?mine=true');
    return result;
  }

  async deleteSkill(skillId) {
    const result = await this._request('DELETE', `/records/${encodeURIComponent(skillId)}`);
    return result;
  }

  async getStats() {
    const result = await this._request('GET', '/stats');
    return result;
  }

  async healthCheck() {
    try {
      const response = await fetch(`${this.baseUrl.replace('/api/v1', '')}/`, {
        signal: AbortSignal.timeout(5000)
      });
      
      return {
        success: response.ok,
        status: response.status
      };
    } catch (error) {
      return {
        success: false,
        error: error.message
      };
    }
  }

  _getCache(key) {
    const cached = this.cache.get(key);
    if (cached && Date.now() < cached.expiry) {
      return cached.value;
    }
    this.cache.delete(key);
    return null;
  }

  _setCache(key, value, ttl = this.cacheTTL) {
    this.cache.set(key, {
      value,
      expiry: Date.now() + ttl
    });
  }

  clearCache() {
    this.cache.clear();
  }
}

module.exports = { CloudCommunityClient };
