const fs = require('fs');
const path = require('path');
const { CloudCommunityClient } = require('./client');

class CloudSync {
  constructor(cloudClient, skillsManager, storage) {
    this.cloudClient = cloudClient;
    this.skillsManager = skillsManager;
    this.storage = storage;
    this.syncStatus = new Map();
  }

  async downloadSkill(cloudSkillId, options = {}) {
    const statusKey = `download:${cloudSkillId}`;
    
    if (this.syncStatus.get(statusKey) === 'processing') {
      return { success: false, error: '正在下载中' };
    }

    this.syncStatus.set(statusKey, 'processing');

    try {
      const result = await this.cloudClient.downloadSkill(cloudSkillId);

      if (!result.success) {
        await this._logSync('DOWNLOAD', null, cloudSkillId, false, result.error);
        return result;
      }

      const skillData = result.data;
      
      const localSkill = await this._saveToLocal(skillData, options);

      await this._logSync('DOWNLOAD', localSkill.slug, cloudSkillId, true, null, skillData);

      this.syncStatus.set(statusKey, 'completed');

      return {
        success: true,
        skill: localSkill,
        cloudSkillId
      };
    } catch (error) {
      this.syncStatus.set(statusKey, 'failed');
      await this._logSync('DOWNLOAD', null, cloudSkillId, false, error.message);
      return { success: false, error: error.message };
    }
  }

  async uploadSkill(skillSlug, options = {}) {
    const statusKey = `upload:${skillSlug}`;
    
    if (this.syncStatus.get(statusKey) === 'processing') {
      return { success: false, error: '正在上传中' };
    }

    this.syncStatus.set(statusKey, 'processing');

    try {
      const skill = await this._getLocalSkill(skillSlug);

      if (!skill) {
        return { success: false, error: `技能 ${skillSlug} 不存在` };
      }

      const uploadData = {
        name: skill.name,
        description: skill.description,
        content: skill.content,
        category: skill.category || 'general',
        tags: skill.keywords || [],
        version: skill.version || '1.0.0',
        isPublic: options.isPublic !== false
      };

      const result = await this.cloudClient.uploadSkill(uploadData);

      if (!result.success) {
        await this._logSync('UPLOAD', skillSlug, null, false, result.error);
        return result;
      }

      const cloudSkillId = result.data?.id;

      await this._logSync('UPLOAD', skillSlug, cloudSkillId, true, null, result.data);

      this.syncStatus.set(statusKey, 'completed');

      return {
        success: true,
        cloudSkillId,
        skillSlug
      };
    } catch (error) {
      this.syncStatus.set(statusKey, 'failed');
      await this._logSync('UPLOAD', skillSlug, null, false, error.message);
      return { success: false, error: error.message };
    }
  }

  async syncFromCloud(skillSlugs = null) {
    const results = {
      downloaded: [],
      failed: [],
      skipped: []
    };

    if (!this.cloudClient.isEnabled()) {
      return { ...results, error: '云端社区未配置' };
    }

    let skillsToSync = [];

    if (skillSlugs) {
      for (const slug of skillSlugs) {
        const searchResult = await this.cloudClient.searchSkills(slug, { limit: 1 });
        if (searchResult.success && searchResult.data?.skills?.length > 0) {
          skillsToSync.push(searchResult.data.skills[0]);
        }
      }
    } else {
      const userSkills = await this.cloudClient.getUserSkills();
      if (userSkills.success && userSkills.data?.skills) {
        skillsToSync = userSkills.data.skills;
      }
    }

    for (const cloudSkill of skillsToSync) {
      const localExists = await this._checkLocalExists(cloudSkill.name);

      if (localExists && !skillSlugs) {
        results.skipped.push(cloudSkill.name);
        continue;
      }

      const result = await this.downloadSkill(cloudSkill.id);

      if (result.success) {
        results.downloaded.push(cloudSkill.name);
      } else {
        results.failed.push({ name: cloudSkill.name, error: result.error });
      }
    }

    return results;
  }

  async syncToCloud(skillSlugs = null) {
    const results = {
      uploaded: [],
      failed: [],
      skipped: []
    };

    if (!this.cloudClient.isEnabled()) {
      return { ...results, error: '云端社区未配置' };
    }

    let skillsToSync = [];

    if (skillSlugs) {
      for (const slug of skillSlugs) {
        const skill = await this._getLocalSkill(slug);
        if (skill) {
          skillsToSync.push(skill);
        }
      }
    } else {
      const allSkills = this.skillsManager?.getAllInstalledSkills?.() || [];
      skillsToSync = allSkills;
    }

    for (const skill of skillsToSync) {
      const cloudExists = await this._checkCloudExists(skill.name);

      if (cloudExists) {
        results.skipped.push(skill.name || skill.slug);
        continue;
      }

      const result = await this.uploadSkill(skill.slug || skill.name);

      if (result.success) {
        results.uploaded.push(skill.name || skill.slug);
      } else {
        results.failed.push({ name: skill.name || skill.slug, error: result.error });
      }
    }

    return results;
  }

  async _getLocalSkill(skillSlug) {
    if (!this.skillsManager) {
      return null;
    }

    const skill = this.skillsManager.getInstalledSkill?.(skillSlug);
    
    if (!skill) {
      return null;
    }

    const skillPath = skill.path;
    const skillMdPath = path.join(skillPath, 'SKILL.md');

    let content = '';
    if (fs.existsSync(skillMdPath)) {
      content = fs.readFileSync(skillMdPath, 'utf8');
    }

    return {
      slug: skillSlug,
      name: skill.name,
      description: skill.description,
      content,
      category: skill.category,
      keywords: skill.keywords,
      path: skillPath
    };
  }

  async _saveToLocal(skillData, options = {}) {
    if (!this.skillsManager) {
      throw new Error('SkillsManager 未设置');
    }

    const installedPath = this.skillsManager.installedPath;
    const skillDir = path.join(installedPath, this._slugify(skillData.name));

    if (!fs.existsSync(skillDir)) {
      fs.mkdirSync(skillDir, { recursive: true });
    }

    const skillMdPath = path.join(skillDir, 'SKILL.md');
    fs.writeFileSync(skillMdPath, skillData.content, 'utf8');

    const metaPath = path.join(skillDir, 'meta.json');
    const meta = {
      name: skillData.name,
      description: skillData.description,
      category: skillData.category || 'general',
      keywords: skillData.tags || [],
      cloudId: skillData.id,
      downloadedAt: new Date().toISOString(),
      version: skillData.version || '1.0.0'
    };
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf8');

    if (this.skillsManager.reloadSkills) {
      this.skillsManager.reloadSkills();
    }

    return {
      slug: this._slugify(skillData.name),
      name: skillData.name,
      path: skillDir
    };
  }

  async _checkLocalExists(skillName) {
    if (!this.skillsManager) {
      return false;
    }

    const slug = this._slugify(skillName);
    const skill = this.skillsManager.getInstalledSkill?.(slug);
    return !!skill;
  }

  async _checkCloudExists(skillName) {
    if (!this.cloudClient.isEnabled()) {
      return false;
    }

    const result = await this.cloudClient.searchSkills(skillName, { limit: 1 });
    
    if (result.success && result.data?.skills?.length > 0) {
      const found = result.data.skills[0];
      return found.name.toLowerCase() === skillName.toLowerCase();
    }

    return false;
  }

  async _logSync(action, skillSlug, cloudSkillId, success, error, syncData = null) {
    if (!this.storage) return;

    await this.storage.recordCloudSync({
      action,
      skillSlug,
      cloudSkillId,
      cloudSkillName: syncData?.name,
      success,
      error,
      syncData
    });
  }

  _slugify(name) {
    return name
      .toLowerCase()
      .replace(/[^a-z0-9\u4e00-\u9fff]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  getSyncStatus(key) {
    return this.syncStatus.get(key);
  }

  clearSyncStatus() {
    this.syncStatus.clear();
  }

  async getSyncHistory(skillSlug, limit = 20) {
    if (!this.storage) {
      return [];
    }

    return this.storage.getCloudSyncHistory(skillSlug, limit);
  }
}

module.exports = { CloudSync };
