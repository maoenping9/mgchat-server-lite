const { CloudCommunityClient } = require('./client');

class CloudSearch {
  constructor(cloudClient, skillsManager, storage) {
    this.cloudClient = cloudClient;
    this.skillsManager = skillsManager;
    this.storage = storage;
  }

  async search(query, options = {}) {
    const results = {
      local: [],
      cloud: [],
      combined: []
    };

    const localResults = await this._searchLocal(query, options);
    results.local = localResults;

    if (this.cloudClient.isEnabled() && options.includeCloud !== false) {
      const cloudResults = await this._searchCloud(query, options);
      results.cloud = cloudResults;

      await this._logCloudSearch(query, cloudResults);
    }

    results.combined = this._mergeResults(results.local, results.cloud, options);

    return results;
  }

  async _searchLocal(query, options) {
    if (!this.skillsManager) {
      return [];
    }

    const skills = this.skillsManager.getAllInstalledSkills ? 
      this.skillsManager.getAllInstalledSkills() : 
      [];
    
    const queryLower = query.toLowerCase();
    const queryWords = queryLower.split(/\s+/);

    const scored = skills.map(skill => {
      let score = 0;
      const nameLower = (skill.name || '').toLowerCase();
      const descLower = (skill.description || '').toLowerCase();
      const keywords = (skill.keywords || []).map(k => k.toLowerCase());

      if (nameLower.includes(queryLower)) {
        score += 10;
      }

      for (const word of queryWords) {
        if (nameLower.includes(word)) {
          score += 5;
        }
        if (descLower.includes(word)) {
          score += 2;
        }
        for (const kw of keywords) {
          if (kw.includes(word)) {
            score += 3;
          }
        }
      }

      return {
        ...skill,
        score,
        source: 'local'
      };
    });

    return scored
      .filter(s => s.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, options.limit || 20);
  }

  async _searchCloud(query, options) {
    const result = await this.cloudClient.searchSkills(query, {
      limit: options.limit || 20,
      categories: options.categories
    });

    if (!result.success) {
      console.error('[CloudSearch] 云端搜索失败:', result.error);
      return [];
    }

    const skills = result.data?.skills || [];
    
    return skills.map(skill => ({
      id: skill.id,
      name: skill.name,
      description: skill.description,
      category: skill.category,
      tags: skill.tags,
      rating: skill.rating,
      downloads: skill.downloads,
      author: skill.author,
      score: skill.relevanceScore || 0,
      source: 'cloud'
    }));
  }

  _mergeResults(local, cloud, options) {
    const merged = [];
    const seenNames = new Set();

    for (const skill of local) {
      const key = skill.name.toLowerCase();
      if (!seenNames.has(key)) {
        seenNames.add(key);
        merged.push(skill);
      }
    }

    for (const skill of cloud) {
      const key = skill.name.toLowerCase();
      if (!seenNames.has(key)) {
        seenNames.add(key);
        merged.push({
          ...skill,
          score: skill.score * 0.8
        });
      }
    }

    merged.sort((a, b) => b.score - a.score);

    return merged.slice(0, options.limit || 20);
  }

  async _logCloudSearch(query, results) {
    if (!this.storage) return;

    for (const skill of results.slice(0, 5)) {
      await this.storage.recordCloudSync({
        action: 'SEARCH',
        cloudSkillId: skill.id,
        cloudSkillName: skill.name,
        success: true,
        syncData: { query }
      });
    }
  }

  async searchByCategory(category, options = {}) {
    const results = {
      local: [],
      cloud: []
    };

    if (this.skillsManager) {
      const skills = this.skillsManager.getSkillsByCategory ?
        this.skillsManager.getSkillsByCategory(category) :
        [];
      
      results.local = skills.map(s => ({ ...s, source: 'local' }));
    }

    if (this.cloudClient.isEnabled() && options.includeCloud !== false) {
      const cloudResult = await this.cloudClient.searchSkills('', {
        categories: [category],
        limit: options.limit || 20
      });

      if (cloudResult.success) {
        results.cloud = (cloudResult.data?.skills || []).map(s => ({
          ...s,
          source: 'cloud'
        }));
      }
    }

    return results;
  }

  async searchSimilar(skillSlug, options = {}) {
    const skill = this.skillsManager?.getInstalledSkill?.(skillSlug);
    
    if (!skill) {
      return { local: [], cloud: [] };
    }

    const query = `${skill.name} ${skill.description}`;
    
    const results = await this.search(query, {
      ...options,
      excludeSlug: skillSlug
    });

    results.local = results.local.filter(s => s.slug !== skillSlug);
    results.combined = results.combined.filter(s => s.slug !== skillSlug);

    return results;
  }

  async getRecommendations(skillSlug, options = {}) {
    const skill = this.skillsManager?.getInstalledSkill?.(skillSlug);
    
    if (!skill) {
      return [];
    }

    const keywords = skill.keywords || [];
    const query = keywords.slice(0, 3).join(' ');

    if (!query) {
      return [];
    }

    const results = await this.search(query, {
      limit: options.limit || 5,
      includeCloud: true
    });

    return results.combined.filter(s => s.slug !== skillSlug);
  }
}

module.exports = { CloudSearch };
