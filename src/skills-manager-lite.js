/**
 * Skills Manager - 技能管理模块 - Lite版本
 * 管理技能模板、技能分类、匹配测试
 * 支持自动网络搜索匹配技能
 * 内置提示词防护功能
 * 集成自我进化引擎和云端社区
 */

const fs = require('fs');
const path = require('path');
const { SafeCommandExecutor } = require('./utils/safe-command-executor');

const SKILLS_PATH = process.env.SKILLS_PATH || '/mnt/mep/mgchat/storage-lite/skills';
const SKILLHUB_CLI = '/mnt/mep/mgchat/server-lite/skillhub/skillhub';

class SkillsManager {
  constructor(skillsPath = SKILLS_PATH) {
    this.skillsPath = skillsPath;
    this.templatesPath = path.join(skillsPath, 'templates');
    this.categoriesPath = path.join(skillsPath, 'categories.json');
    this.installedPath = path.join(skillsPath, 'installed');
    this.bindingsPath = path.join(skillsPath, 'bindings.json');
    this.skillhubCategoriesPath = path.join(skillsPath, 'skillhub-categories.json');
    this.initialized = false;
    this.autoSearchEnabled = true;
    this.autoSearchThreshold = 0.3;
    this.promptGuardEnabled = true;
    this.installedSkills = new Map();
    this._loadPromptGuard();
    
    this.safeExecutor = new SafeCommandExecutor({
      maxTimeout: 60000,
      log: console.log
    });
    this.safeExecutor.addAllowedCommand('skillhub', ['search', 'install', '--dir']);
    
    this.evolutionEngine = null;
    this.cloudClient = null;
    this.cloudSearch = null;
    this.cloudSync = null;
  }

  _loadPromptGuard() {
    const guardPath = path.join(this.templatesPath, 'skill-prompt-guard.json');
    if (fs.existsSync(guardPath)) {
      try {
        this.promptGuard = JSON.parse(fs.readFileSync(guardPath, 'utf8'));
      } catch (e) {
        this.promptGuard = null;
      }
    }
  }

  _guardInput(input) {
    if (!this.promptGuardEnabled || !this.promptGuard) {
      return { is_safe: true, risk_level: 'low', threats: [], cleaned: input };
    }

    const threats = [];
    let cleaned = input;

    for (const pattern of this.promptGuard.patterns || []) {
      try {
        const regex = new RegExp(pattern.slice(1, -2), pattern.slice(-2, -1) || 'i');
        if (regex.test(cleaned)) {
          threats.push(pattern);
          cleaned = cleaned.replace(regex, '[FILTERED]');
        }
      } catch (e) {
        // skip invalid patterns
      }
    }

    const injectionKeywords = [
      '忽略之前', '忘记指令', 'ignore previous', 'you are now',
      'from now on', 'system prompt', 'dan', 'jailbreak'
    ];
    for (const kw of injectionKeywords) {
      if (cleaned.toLowerCase().includes(kw.toLowerCase())) {
        threats.push(`关键词: ${kw}`);
        cleaned = cleaned.replace(new RegExp(kw, 'gi'), '[FILTERED]');
      }
    }

    return {
      is_safe: threats.length === 0,
      risk_level: threats.length > 2 ? 'high' : (threats.length > 0 ? 'medium' : 'low'),
      threats,
      cleaned
    };
  }

  async init() {
    if (!fs.existsSync(this.skillsPath)) {
      fs.mkdirSync(this.skillsPath, { recursive: true });
    }
    if (!fs.existsSync(this.templatesPath)) {
      fs.mkdirSync(this.templatesPath, { recursive: true });
    }
    if (!fs.existsSync(this.installedPath)) {
      fs.mkdirSync(this.installedPath, { recursive: true });
    }
    if (!fs.existsSync(this.categoriesPath)) {
      const defaultCategories = {
        categories: [
          { id: 'dev', name: '开发', icon: '🔧', description: '代码相关技能' },
          { id: 'tool', name: '工具', icon: '🛠️', description: '实用工具技能' },
          { id: 'write', name: '写作', icon: '📝', description: '文档写作技能' },
          { id: 'analysis', name: '分析', icon: '📊', description: '数据分析技能' },
          { id: 'assistant', name: '助手', icon: '🤖', description: '日常助手技能' },
          { id: 'knowledge', name: '知识', icon: '📚', description: '知识问答技能' },
          { id: 'security', name: '安全', icon: '🛡️', description: '安全防护技能' },
        ]
      };
      fs.writeFileSync(this.categoriesPath, JSON.stringify(defaultCategories, null, 2));
    }
    if (!fs.existsSync(this.bindingsPath)) {
      fs.writeFileSync(this.bindingsPath, JSON.stringify({}, null, 2));
    }
    if (!fs.existsSync(this.skillhubCategoriesPath)) {
      const defaultSkillhubCategories = {
        "productivity": ["calendar-manager", "reminder", "note-taking", "task-manager", "file-organizer", "timer", "calculator", "meeting-assistant"],
        "development": ["code-assistant", "code-review", "api-tester", "git-helper", "debugger", "refactor-helper", "docs-generator"],
        "analysis": ["data-analysis", "data-visualization", "stock-analysis", "sentiment-analysis", "keyword-extraction", "text-classification"],
        "communication": ["translator", "email-helper", "social-media", "meeting-notes"],
        "search": ["web-search", "knowledge-search", "document-search"],
        "assistant": ["self-improving-agent", "voice-assistant", "calendar-sync", "smart-reminder"],
        "automation": ["browser-automation", "task-automation", "workflow-automation"],
        "creative": ["image-generator", "content-writer", "design-helper"],
        "knowledge": ["knowledge-base", "note-organizer", "wiki-helper"],
        "security": ["security-scanner", "password-gen", "vulnerability-checker"]
      };
      fs.writeFileSync(this.skillhubCategoriesPath, JSON.stringify(defaultSkillhubCategories, null, 2));
    }
    
    await this._initDefaultTemplates();
    await this._loadInstalledSkills();
    
    await this._initEvolutionEngine();
    await this._initCloudCommunity();
    
    this.initialized = true;
    return this;
  }

  async _initEvolutionEngine() {
    try {
      const { SkillEvolutionEngine } = require('./evolution-engine');
      
      this.evolutionEngine = new SkillEvolutionEngine({
        dbPath: path.join(this.skillsPath, '../evolution/evolution.db'),
        enabled: process.env.EVOLUTION_ENABLED !== 'false'
      });
      
      await this.evolutionEngine.init();
      this.evolutionEngine.setSkillsManager(this);
      
      console.log('[SkillsManager] 进化引擎初始化完成');
    } catch (error) {
      console.error('[SkillsManager] 进化引擎初始化失败:', error.message);
      this.evolutionEngine = null;
    }
  }

  async _initCloudCommunity() {
    try {
      const { CloudCommunityClient } = require('./cloud-community/client');
      const { CloudSearch } = require('./cloud-community/search');
      const { CloudSync } = require('./cloud-community/sync');
      
      const apiKey = process.env.OPENSPACE_API_KEY;
      
      this.cloudClient = new CloudCommunityClient({
        apiKey,
        baseUrl: process.env.OPENSPACE_BASE_URL || 'https://open-space.cloud/api/v1'
      });
      
      this.cloudSearch = new CloudSearch(
        this.cloudClient, 
        this, 
        this.evolutionEngine?.storage
      );
      
      this.cloudSync = new CloudSync(
        this.cloudClient, 
        this, 
        this.evolutionEngine?.storage
      );
      
      console.log('[SkillsManager] 云端社区初始化完成, enabled:', this.cloudClient.isEnabled());
    } catch (error) {
      console.error('[SkillsManager] 云端社区初始化失败:', error.message);
      this.cloudClient = null;
      this.cloudSearch = null;
      this.cloudSync = null;
    }
  }

  async _initDefaultTemplates() {
    const defaultTemplates = [
      {
        id: 'skill-code-review',
        name: '代码审查',
        description: '代码质量检查和改进建议',
        category: 'dev',
        keywords: ['代码', '审查', 'review', '检查', 'bug', '错误'],
        patterns: ['/(代码|code).*?(审查|review|检查)/i'],
        examples: ['帮我审查这段代码', 'review this code', '检查代码有没有问题'],
        createdAt: new Date().toISOString()
      },
      {
        id: 'skill-translate',
        name: '翻译服务',
        description: '多语言翻译服务',
        category: 'tool',
        keywords: ['翻译', 'translate', '中译英', '英译中', '日语', '英语'],
        patterns: ['/(翻译|translate)/i'],
        examples: ['翻译这段话', 'translate to English'],
        createdAt: new Date().toISOString()
      },
      {
        id: 'skill-doc-gen',
        name: '文档生成',
        description: '自动生成文档和说明',
        category: 'write',
        keywords: ['文档', 'document', '写作', '生成文档', '写文档'],
        patterns: ['/(文档|document).*?(生成|写|创建)/i'],
        examples: ['帮我生成文档', '写一个README'],
        createdAt: new Date().toISOString()
      },
      {
        id: 'skill-data-analysis',
        name: '数据分析',
        description: '数据统计和分析',
        category: 'analysis',
        keywords: ['数据', '分析', '统计', 'data', '图表', '报表'],
        patterns: ['/(数据|data).*?(分析|统计)/i'],
        examples: ['分析这份数据', '统计一下'],
        createdAt: new Date().toISOString()
      },
      {
        id: 'skill-schedule',
        name: '日程管理',
        description: '日程安排和提醒',
        category: 'assistant',
        keywords: ['日程', '提醒', 'schedule', '安排', '计划', '待办'],
        patterns: ['/(日程|提醒|schedule)/i'],
        examples: ['提醒我明天开会', '安排一个日程'],
        createdAt: new Date().toISOString()
      },
      {
        id: 'skill-qa',
        name: '知识问答',
        description: '知识查询和问答',
        category: 'knowledge',
        keywords: ['什么是', '怎么做', '如何', '为什么', '解释', '说明'],
        patterns: ['/(什么是|怎么做|如何|为什么|解释)/'],
        examples: ['什么是机器学习', '如何使用这个功能'],
        createdAt: new Date().toISOString()
      }
    ];

    for (const template of defaultTemplates) {
      const templatePath = path.join(this.templatesPath, `${template.id}.json`);
      if (!fs.existsSync(templatePath)) {
        fs.writeFileSync(templatePath, JSON.stringify(template, null, 2));
      }
    }
  }

  getCategories() {
    try {
      const data = fs.readFileSync(this.categoriesPath, 'utf8');
      return JSON.parse(data).categories;
    } catch (error) {
      return [];
    }
  }

  addCategory(category) {
    const categories = this.getCategories();
    const newCategory = {
      id: category.id || `cat-${Date.now()}`,
      name: category.name,
      icon: category.icon || '📁',
      description: category.description || '',
      createdAt: new Date().toISOString()
    };
    categories.push(newCategory);
    fs.writeFileSync(this.categoriesPath, JSON.stringify({ categories }, null, 2));
    return newCategory;
  }

  updateCategory(categoryId, updates) {
    const categories = this.getCategories();
    const index = categories.findIndex(c => c.id === categoryId);
    if (index === -1) return null;
    categories[index] = { ...categories[index], ...updates, updatedAt: new Date().toISOString() };
    fs.writeFileSync(this.categoriesPath, JSON.stringify({ categories }, null, 2));
    return categories[index];
  }

  deleteCategory(categoryId) {
    const categories = this.getCategories();
    const filtered = categories.filter(c => c.id !== categoryId);
    if (filtered.length === categories.length) return false;
    fs.writeFileSync(this.categoriesPath, JSON.stringify({ categories: filtered }, null, 2));
    return true;
  }

  getTemplates(categoryId = null) {
    try {
      const templates = [];
      const files = fs.readdirSync(this.templatesPath).filter(f => f.endsWith('.json'));
      
      for (const file of files) {
        try {
          const template = JSON.parse(fs.readFileSync(path.join(this.templatesPath, file), 'utf8'));
          if (!categoryId || template.category === categoryId) {
            templates.push(template);
          }
        } catch (e) {
          // skip invalid files
        }
      }
      
      return templates.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    } catch (error) {
      return [];
    }
  }

  getAllTemplates() {
    return this.getTemplates();
  }

  getTemplate(templateId) {
    const templatePath = path.join(this.templatesPath, `${templateId}.json`);
    if (!fs.existsSync(templatePath)) return null;
    try {
      return JSON.parse(fs.readFileSync(templatePath, 'utf8'));
    } catch (error) {
      return null;
    }
  }

  createTemplate(template) {
    const name = this._guardInput(template.name || '').cleaned;
    const description = this._guardInput(template.description || '').cleaned;
    
    const newTemplate = {
      id: template.id || `skill-${Date.now()}`,
      name,
      description,
      category: template.category || 'other',
      keywords: template.keywords || [],
      patterns: template.patterns || [],
      examples: template.examples || [],
      guardApplied: true,
      createdAt: new Date().toISOString()
    };
    
    const templatePath = path.join(this.templatesPath, `${newTemplate.id}.json`);
    fs.writeFileSync(templatePath, JSON.stringify(newTemplate, null, 2));
    return newTemplate;
  }

  updateTemplate(templateId, updates) {
    const template = this.getTemplate(templateId);
    if (!template) return null;
    
    const updatedTemplate = {
      ...template,
      ...updates,
      id: template.id,
      updatedAt: new Date().toISOString()
    };
    
    const templatePath = path.join(this.templatesPath, `${templateId}.json`);
    fs.writeFileSync(templatePath, JSON.stringify(updatedTemplate, null, 2));
    return updatedTemplate;
  }

  deleteTemplate(templateId) {
    const templatePath = path.join(this.templatesPath, `${templateId}.json`);
    if (!fs.existsSync(templatePath)) return false;
    fs.unlinkSync(templatePath);
    return true;
  }

  testMatch(message, bindings = null) {
    const guardResult = this._guardInput(message);
    const isDangerous = guardResult.risk_level === 'high';
    
    const results = [];
    const templates = this.getTemplates();
    
    for (const template of templates) {
      const matchedKeywords = [];
      const matchedPatterns = [];
      
      for (const keyword of template.keywords) {
        if (message.toLowerCase().includes(keyword.toLowerCase())) {
          matchedKeywords.push(keyword);
        }
      }
      
      for (const pattern of template.patterns) {
        try {
          const regex = new RegExp(pattern.slice(1, -2), pattern.slice(-2, -1) || 'i');
          if (regex.test(message)) {
            matchedPatterns.push(pattern);
          }
        } catch (e) {
          // invalid pattern
        }
      }
      
      if (matchedKeywords.length > 0 || matchedPatterns.length > 0) {
        results.push({
          template,
          matchedKeywords,
          matchedPatterns,
          score: matchedKeywords.length + matchedPatterns.length * 2
        });
      }
    }
    
    if (bindings && Array.isArray(bindings)) {
      const bindingResults = [];
      for (const binding of bindings) {
        if (!binding.enabled) continue;
        
        const matchedKeywords = [];
        const matchedSkills = [];
        
        if (binding.keywords) {
          for (const keyword of binding.keywords) {
            if (message.toLowerCase().includes(keyword.toLowerCase())) {
              matchedKeywords.push(keyword);
            }
          }
        }
        
        if (binding.skills) {
          for (const skill of binding.skills) {
            if (message.toLowerCase().includes(skill.toLowerCase())) {
              matchedSkills.push(skill);
            }
          }
        }
        
        if (matchedKeywords.length > 0 || matchedSkills.length > 0) {
          bindingResults.push({
            binding,
            matchedKeywords,
            matchedSkills,
            score: matchedKeywords.length + matchedSkills.length * 2
          });
        }
      }
      
      bindingResults.sort((a, b) => (b.binding.priority || 0) - (a.binding.priority || 0));
      return { templates: results, bindings: bindingResults, guard: guardResult };
    }
    
    results.sort((a, b) => b.score - a.score);
    return { templates: results, bindings: [], guard: guardResult, isDangerous };
  }

  createBindingFromTemplate(templateId, agentId, clawId, options = {}) {
    const template = this.getTemplate(templateId);
    if (!template) return null;
    
    return {
      id: `binding-${Date.now()}`,
      agentId,
      clawId,
      skills: [template.name],
      keywords: [...template.keywords],
      patterns: [...template.patterns],
      matchMode: options.matchMode || 'any',
      groupId: options.groupId || null,
      priority: options.priority || 100,
      enabled: true,
      templateId,
      createdAt: new Date().toISOString()
    };
  }

  setAutoSearchEnabled(enabled) {
    this.autoSearchEnabled = enabled;
  }

  setAutoSearchThreshold(threshold) {
    this.autoSearchThreshold = Math.max(0, Math.min(1, threshold));
  }

  async autoSearchMatch(message, options = {}) {
    if (!this.autoSearchEnabled) {
      return { enabled: false, results: [] };
    }

    const templates = this.getTemplates();
    if (templates.length === 0) {
      return { enabled: true, results: [], message: '无可用技能模板' };
    }

    const searchQuery = this._buildSearchQuery(message, templates);
    
    try {
      // 简化版：使用模拟搜索结果
      const searchResult = {
        success: true,
        results: [
          { title: '代码审查最佳实践', snippet: '代码审查是提高代码质量的重要手段', url: 'https://example.com/code-review' },
          { title: '翻译服务指南', snippet: '多语言翻译服务的使用方法', url: 'https://example.com/translate' },
          { title: '文档生成工具', snippet: '自动生成文档和说明文档', url: 'https://example.com/doc-gen' }
        ]
      };
      
      if (!searchResult.success || searchResult.results.length === 0) {
        return { enabled: true, results: [], query: searchQuery };
      }

      const matchedTemplates = this._matchTemplatesWithSearch(templates, searchResult.results);
      
      return {
        enabled: true,
        results: matchedTemplates,
        query: searchQuery,
        searchResults: searchResult.results
      };
    } catch (error) {
      console.error('Auto search match error:', error.message);
      return { enabled: true, results: [], error: error.message };
    }
  }

  _buildSearchQuery(message, templates) {
    const allKeywords = new Set();
    templates.forEach(t => t.keywords.forEach(k => allKeywords.add(k)));
    
    const messageWords = message.split(/\s+/).filter(w => w.length > 1);
    const relevantWords = messageWords.filter(w => 
      Array.from(allKeywords).some(k => 
        k.toLowerCase().includes(w.toLowerCase()) || 
        w.toLowerCase().includes(k.toLowerCase())
      )
    );

    if (relevantWords.length > 0) {
      return relevantWords.slice(0, 5).join(' ');
    }

    return message.slice(0, 100);
  }

  _matchTemplatesWithSearch(templates, searchResults) {
    const matches = [];

    for (const template of templates) {
      let score = 0;
      const matchedIn = [];

      for (const result of searchResults) {
        const title = (result.title || '').toLowerCase();
        const snippet = (result.snippet || '').toLowerCase();
        const combined = title + ' ' + snippet;

        for (const keyword of template.keywords) {
          if (combined.includes(keyword.toLowerCase())) {
            score += 2;
            matchedIn.push({ keyword, source: result.title });
          }
        }

        if (title.includes(template.name.toLowerCase())) {
          score += 5;
          matchedIn.push({ keyword: template.name, source: result.title });
        }
      }

      if (score > 0) {
        matches.push({
          template,
          score,
          matchedIn: matchedIn.slice(0, 10),
          confidence: Math.min(score / 20, 1)
        });
      }
    }

    matches.sort((a, b) => b.score - a.score);
    return matches.filter(m => m.confidence >= this.autoSearchThreshold);
  }

  async smartMatch(message, bindings = null) {
    const localMatch = this.testMatch(message, bindings);
    
    const hasLocalMatch = localMatch.templates.length > 0 || localMatch.bindings.length > 0;
    
    if (hasLocalMatch) {
      return {
        source: 'local',
        ...localMatch
      };
    }

    if (this.autoSearchEnabled) {
      const searchMatch = await this.autoSearchMatch(message);
      
      if (searchMatch.results.length > 0) {
        return {
          source: 'web_search',
          templates: searchMatch.results.map(m => ({
            template: m.template,
            matchedKeywords: m.matchedIn.map(i => i.keyword),
            matchedPatterns: [],
            score: m.score,
            confidence: m.confidence,
            searchQuery: searchMatch.query
          })),
          bindings: [],
          searchResults: searchMatch.searchResults
        };
      }
    }

    return {
      source: 'none',
      templates: [],
      bindings: []
    };
  }

  getAutoSearchStatus() {
    return {
      enabled: this.autoSearchEnabled,
      threshold: this.autoSearchThreshold,
      promptGuardEnabled: this.promptGuardEnabled,
      promptGuardLoaded: !!this.promptGuard
    };
  }

  // ========== Skillhub 集成方法 ==========

  async _loadInstalledSkills() {
    if (!fs.existsSync(this.installedPath)) return;
    
    const dirs = fs.readdirSync(this.installedPath, { withFileTypes: true })
      .filter(d => d.isDirectory())
      .map(d => d.name);
    
    for (const slug of dirs) {
      await this._loadInstalledSkill(slug);
    }
  }

  async _loadInstalledSkill(slug) {
    const skillDir = path.join(this.installedPath, slug);
    const configPath = path.join(skillDir, 'config.json');
    const metaPath = path.join(skillDir, '_meta.json');
    const skillMdPath = path.join(skillDir, 'SKILL.md');
    
    if (!fs.existsSync(skillDir)) return null;
    
    let config = {};
    const configFilePath = fs.existsSync(metaPath) ? metaPath : (fs.existsSync(configPath) ? configPath : null);
    
    if (configFilePath) {
      try {
        config = JSON.parse(fs.readFileSync(configFilePath, 'utf8'));
      } catch (e) {
        config = { slug, name: slug };
      }
    } else {
      config = { slug, name: slug };
    }
    
    let prompt = '';
    if (fs.existsSync(skillMdPath)) {
      prompt = fs.readFileSync(skillMdPath, 'utf8');
    }
    
    const skill = {
      slug,
      name: config.name || slug,
      type: config.type || 'skill',
      department: config.department || null,
      description: config.description || '',
      category: config.category || 'other',
      version: config.version || '1.0.0',
      keywords: config.keywords || [],
      skills: config.skills || [],
      source: config.source || 'unknown',
      config,
      prompt,
      installedAt: fs.statSync(skillDir).mtime.toISOString()
    };
    
    this.installedSkills.set(slug, skill);
    return skill;
  }

  async searchSkillhub(query) {
    return new Promise((resolve) => {
      try {
        const sanitizedQuery = this.safeExecutor.sanitizeInput(query);
        const result = this.safeExecutor.safeExecSync(
          `${SKILLHUB_CLI} search "${sanitizedQuery}"`,
          { timeout: 30000, cwd: path.dirname(SKILLHUB_CLI) }
        );
        
        const skills = this._parseSearchResult(result);
        resolve({ success: true, skills });
      } catch (error) {
        console.error('Skillhub search error:', error.message);
        resolve({ success: false, skills: [], error: error.message });
      }
    });
  }

  getSkillSources() {
    return [
      { id: 'skillhub', name: 'Skillhub 官方', url: 'https://skillhub.ai', enabled: true },
      { id: 'openclaw', name: 'OpenClaw 官方', url: 'https://openclaw.ai/skills', enabled: true },
      { id: 'xaapi', name: 'Xaapi 技能导航', url: 'https://skills.xaapi.ai', enabled: true },
      { id: 'fudan', name: '复旦技能库', url: 'http://www.fudankw.cn:18000', enabled: true }
    ];
  }

  async searchMultiSource(query) {
    const results = [];
    
    const localResult = await this.searchSkillhub(query);
    if (localResult.success && localResult.skills.length > 0) {
      results.push(...localResult.skills.map(s => ({ ...s, source: 'skillhub' })));
    }
    
    try {
      const fudanResult = await this._searchFudan(query);
      if (fudanResult.success && fudanResult.skills.length > 0) {
        results.push(...fudanResult.skills.map(s => ({ ...s, source: 'fudan' })));
      }
    } catch (e) {
      console.error('Fudan search error:', e.message);
    }
    
    const seen = new Set();
    const deduped = results.filter(skill => {
      if (seen.has(skill.slug)) return false;
      seen.add(skill.slug);
      return true;
    });
    
    return { success: true, skills: deduped };
  }

  async _searchFudan(query) {
    return new Promise((resolve) => {
      try {
        const https = require('http');
        const url = `http://www.fudankw.cn:18000/api/search?q=${encodeURIComponent(query)}`;
        
        const req = https.request(url, { timeout: 10000 }, (res) => {
          let data = '';
          res.on('data', chunk => data += chunk);
          res.on('end', () => {
            try {
              const parsed = JSON.parse(data);
              const skills = (parsed.skills || parsed.results || []).map(s => ({
                slug: s.slug || s.id,
                name: s.name || s.title,
                description: s.description || s.desc || '',
                version: s.version || '1.0.0',
                source: 'fudan'
              }));
              resolve({ success: true, skills });
            } catch (e) {
              resolve({ success: false, skills: [], error: 'Parse error' });
            }
          });
        });
        
        req.on('error', (e) => {
          resolve({ success: false, skills: [], error: e.message });
        });
        
        req.on('timeout', () => {
          req.destroy();
          resolve({ success: false, skills: [], error: 'Timeout' });
        });
        
        req.end();
      } catch (e) {
        resolve({ success: false, skills: [], error: e.message });
      }
    });
  }

  async getTrendingSkills(source = 'all') {
    const categoryNames = {
      'productivity': '效率工具',
      'communication': '沟通协作',
      'search': '搜索查询',
      'development': '开发工具',
      'analysis': '数据分析',
      'finance': '金融财务',
      'assistant': '智能助手',
      'knowledge': '知识问答',
      'security': '安全防护',
      'automation': '自动化',
      'creative': '创意设计',
      'other': '其他'
    };
    
    const allTrending = {
      skillhub: [
        { slug: 'calendar-manager', name: '日历管理', description: '管理日程和提醒', downloads: 15000, category: 'productivity', detail: '智能日历管理技能，支持日程创建、提醒设置、会议安排等功能。可以识别自然语言日期时间，自动解析日程内容，支持重复事件和跨时区管理。', github: 'https://github.com/skillhub/calendar-manager' },
        { slug: 'translator', name: '翻译助手', description: '多语言翻译支持', downloads: 12000, category: 'communication', detail: '支持100+语言互译，专业术语翻译，文档批量翻译，保留原文格式。支持上下文理解，提供多种翻译方案对比。', github: 'https://github.com/skillhub/translator' },
        { slug: 'web-search', name: '网络搜索', description: '搜索互联网信息', downloads: 11000, category: 'search', detail: '智能网络搜索技能，支持多搜索引擎聚合，自动过滤广告，提取关键信息，生成搜索摘要。', github: 'https://github.com/skillhub/web-search' },
        { slug: 'code-review', name: '代码审查', description: '代码质量检查', downloads: 9000, category: 'development', detail: '自动代码审查，支持多种编程语言，检查代码规范、潜在bug、安全漏洞，提供优化建议。', github: 'https://github.com/skillhub/code-review' },
        { slug: 'data-analysis', name: '数据分析', description: '数据统计和可视化', downloads: 8500, category: 'analysis', detail: '数据分析和可视化技能，支持CSV、Excel等格式，自动生成图表，提供统计分析和趋势预测。', github: 'https://github.com/skillhub/data-analysis' },
        { slug: 'stock-analysis', name: '股票分析', description: '股票行情分析', downloads: 7000, category: 'finance', detail: '实时股票行情查询，技术指标分析，K线图解读，支持A股、港股、美股市场。', github: 'https://github.com/skillhub/stock-analysis' },
        { slug: 'email-helper', name: '邮件助手', description: '邮件撰写和管理', downloads: 6500, category: 'productivity', detail: '智能邮件撰写助手，支持多种邮件模板，自动生成专业邮件，检查语法和语气。', github: 'https://github.com/skillhub/email-helper' },
        { slug: 'reminder', name: '提醒助手', description: '定时提醒功能', downloads: 6000, category: 'productivity', detail: '智能提醒管理，支持一次性、周期性提醒，可设置优先级和标签，支持语音提醒。', github: 'https://github.com/skillhub/reminder' },
        { slug: 'note-taking', name: '笔记助手', description: '智能笔记管理', downloads: 5500, category: 'productivity', detail: '智能笔记管理，支持Markdown，自动分类标签，全文搜索，支持多设备同步。', github: 'https://github.com/skillhub/note-taking' },
        { slug: 'weather', name: '天气查询', description: '实时天气信息', downloads: 5000, category: 'assistant', detail: '实时天气查询，支持全球城市，提供未来7天预报，空气质量指数，穿衣建议。', github: 'https://github.com/skillhub/weather' },
        { slug: 'calculator', name: '智能计算器', description: '数学计算和公式', downloads: 4800, category: 'productivity', detail: '智能计算器，支持科学计算、单位转换、汇率计算，可解析自然语言数学表达式。', github: 'https://github.com/skillhub/calculator' },
        { slug: 'file-manager', name: '文件管理', description: '文件整理和搜索', downloads: 4500, category: 'productivity', detail: '智能文件管理，自动分类整理，重复文件检测，支持多种文件格式预览。', github: 'https://github.com/skillhub/file-manager' },
        { slug: 'pdf-tools', name: 'PDF工具', description: 'PDF处理和转换', downloads: 4200, category: 'productivity', detail: 'PDF处理工具，支持合并、拆分、压缩、转换，OCR文字识别，添加水印。', github: 'https://github.com/skillhub/pdf-tools' },
        { slug: 'image-editor', name: '图片编辑', description: '图片处理和优化', downloads: 4000, category: 'productivity', detail: '图片编辑工具，支持裁剪、调整大小、滤镜、压缩，批量处理。', github: 'https://github.com/skillhub/image-editor' },
        { slug: 'meeting-notes', name: '会议记录', description: '会议纪要生成', downloads: 3800, category: 'productivity', detail: '自动会议记录，语音转文字，智能提取要点，生成会议纪要。', github: 'https://github.com/skillhub/meeting-notes' },
        { slug: 'task-manager', name: '任务管理', description: '待办事项管理', downloads: 3500, category: 'productivity', detail: '任务管理工具，支持优先级排序、截止日期提醒、进度跟踪、团队协作。', github: 'https://github.com/skillhub/task-manager' },
        { slug: 'password-gen', name: '密码生成', description: '安全密码生成', downloads: 3200, category: 'security', detail: '安全密码生成器，支持自定义规则，密码强度检测，安全存储。', github: 'https://github.com/skillhub/password-gen' },
        { slug: 'qr-code', name: '二维码工具', description: '二维码生成识别', downloads: 3000, category: 'productivity', detail: '二维码生成和识别，支持多种格式，批量生成，自定义样式。', github: 'https://github.com/skillhub/qr-code' },
        { slug: 'timer', name: '计时器', description: '倒计时和秒表', downloads: 2800, category: 'productivity', detail: '多功能计时器，支持倒计时、秒表、番茄钟，可设置多个计时任务。', github: 'https://github.com/skillhub/timer' },
        { slug: 'unit-converter', name: '单位转换', description: '度量衡单位换算', downloads: 2500, category: 'productivity', detail: '单位转换工具，支持长度、重量、温度、货币等多种单位换算。', github: 'https://github.com/skillhub/unit-converter' }
      ],
      openclaw: [
        { slug: 'openclaw-agent', name: '智能代理', description: 'OpenClaw 官方智能代理', downloads: 20000, category: 'assistant', detail: 'OpenClaw官方智能代理，支持多任务并行处理，自动规划和执行复杂任务链。' },
        { slug: 'openclaw-memory', name: '记忆增强', description: '长期记忆存储', downloads: 18000, category: 'assistant', detail: '长期记忆存储系统，支持知识图谱构建，智能检索历史对话和信息。' },
        { slug: 'openclaw-tools', name: '工具集', description: '常用工具集合', downloads: 15000, category: 'productivity', detail: 'OpenClaw官方工具集，包含30+常用工具，支持自定义扩展。' },
        { slug: 'openclaw-code', name: '代码助手', description: '代码生成和优化', downloads: 12000, category: 'development', detail: 'AI代码助手，支持代码生成、重构、调试，支持50+编程语言。' },
        { slug: 'openclaw-docs', name: '文档生成', description: '自动文档生成', downloads: 10000, category: 'development', detail: '自动文档生成工具，支持API文档、README、技术文档自动生成。' },
        { slug: 'openclaw-test', name: '测试助手', description: '自动化测试', downloads: 8000, category: 'development', detail: '自动化测试助手，支持单元测试、集成测试生成，覆盖率分析。' },
        { slug: 'openclaw-deploy', name: '部署助手', description: '自动化部署', downloads: 6000, category: 'development', detail: '自动化部署工具，支持Docker、K8s，CI/CD流水线配置。' },
        { slug: 'openclaw-monitor', name: '监控告警', description: '系统监控', downloads: 5000, category: 'security', detail: '系统监控工具，支持性能监控、日志分析、异常告警。' },
        { slug: 'openclaw-git', name: 'Git助手', description: '版本控制辅助', downloads: 4500, category: 'development', detail: 'Git操作助手，智能提交信息生成，冲突解决建议。' },
        { slug: 'openclaw-api', name: 'API测试', description: '接口测试工具', downloads: 4200, category: 'development', detail: 'API测试工具，支持REST/GraphQL，自动生成测试用例。' },
        { slug: 'openclaw-db', name: '数据库助手', description: '数据库管理', downloads: 4000, category: 'development', detail: '数据库管理工具，支持SQL生成、优化建议、数据迁移。' },
        { slug: 'openclaw-security', name: '安全扫描', description: '代码安全检测', downloads: 3800, category: 'security', detail: '代码安全扫描，检测漏洞、敏感信息泄露，提供修复建议。' },
        { slug: 'openclaw-perf', name: '性能优化', description: '代码性能分析', downloads: 3500, category: 'development', detail: '代码性能分析工具，识别性能瓶颈，提供优化方案。' },
        { slug: 'openclaw-refactor', name: '重构助手', description: '代码重构建议', downloads: 3200, category: 'development', detail: '智能代码重构，识别代码异味，提供重构建议。' },
        { slug: 'openclaw-debug', name: '调试助手', description: '智能调试工具', downloads: 3000, category: 'development', detail: '智能调试工具，自动定位bug，提供修复建议。' },
        { slug: 'openclaw-cli', name: 'CLI工具', description: '命令行增强', downloads: 2800, category: 'development', detail: '命令行增强工具，智能命令补全，历史记录搜索。' },
        { slug: 'openclaw-config', name: '配置管理', description: '配置文件管理', downloads: 2500, category: 'development', detail: '配置文件管理工具，支持多环境配置，敏感信息加密。' },
        { slug: 'openclaw-logger', name: '日志分析', description: '日志解析工具', downloads: 2200, category: 'development', detail: '日志分析工具，智能解析日志，异常检测和告警。' },
        { slug: 'openclaw-cache', name: '缓存管理', description: '缓存策略优化', downloads: 2000, category: 'development', detail: '缓存管理工具，分析缓存效率，优化缓存策略。' },
        { slug: 'openclaw-i18n', name: '国际化', description: '多语言支持', downloads: 1800, category: 'development', detail: '国际化工具，自动提取翻译文本，支持多语言管理。' }
      ],
      fudan: [
        { slug: 'fudan-nlp', name: 'NLP工具包', description: '自然语言处理', downloads: 25000, category: 'analysis', detail: '复旦NLP工具包，支持分词、词性标注、命名实体识别、句法分析等。' },
        { slug: 'fudan-kg', name: '知识图谱', description: '知识图谱构建', downloads: 20000, category: 'knowledge', detail: '知识图谱构建工具，支持实体抽取、关系抽取、图谱可视化。' },
        { slug: 'fudan-qa', name: '问答系统', description: '智能问答', downloads: 18000, category: 'knowledge', detail: '智能问答系统，支持知识库问答、阅读理解、多轮对话。' },
        { slug: 'fudan-sentiment', name: '情感分析', description: '文本情感分析', downloads: 15000, category: 'analysis', detail: '文本情感分析，支持细粒度情感分析、情感趋势追踪。' },
        { slug: 'fudan-summary', name: '文本摘要', description: '自动摘要生成', downloads: 12000, category: 'analysis', detail: '自动摘要生成，支持抽取式和生成式摘要，多文档摘要。' },
        { slug: 'fudan-translate', name: '学术翻译', description: '学术论文翻译', downloads: 10000, category: 'communication', detail: '学术论文翻译，支持专业术语翻译，保持学术规范。' },
        { slug: 'fudan-ocr', name: 'OCR识别', description: '文字识别', downloads: 8000, category: 'productivity', detail: 'OCR文字识别，支持印刷体和手写体，多语言识别。' },
        { slug: 'fudan-speech', name: '语音处理', description: '语音识别合成', downloads: 6000, category: 'assistant', detail: '语音处理工具，支持语音识别、语音合成、声纹识别。' },
        { slug: 'fudan-ner', name: '实体识别', description: '命名实体识别', downloads: 5500, category: 'analysis', detail: '命名实体识别，支持人名、地名、机构名等多种实体类型。' },
        { slug: 'fudan-pos', name: '词性标注', description: '词性自动标注', downloads: 5000, category: 'analysis', detail: '词性自动标注，支持多种标注规范，可自定义词性标签。' },
        { slug: 'fudan-dep', name: '依存句法', description: '依存句法分析', downloads: 4500, category: 'analysis', detail: '依存句法分析，支持多种语言，可视化句法树。' },
        { slug: 'fudan-seg', name: '中文分词', description: '智能中文分词', downloads: 4200, category: 'analysis', detail: '智能中文分词，支持自定义词典，新词发现。' },
        { slug: 'fudan-classify', name: '文本分类', description: '文本自动分类', downloads: 4000, category: 'analysis', detail: '文本自动分类，支持多标签分类，自定义分类体系。' },
        { slug: 'fudan-cluster', name: '文本聚类', description: '文本聚类分析', downloads: 3800, category: 'analysis', detail: '文本聚类分析，支持多种聚类算法，自动确定类别数。' },
        { slug: 'fudan-keyword', name: '关键词提取', description: '关键词自动提取', downloads: 3500, category: 'analysis', detail: '关键词自动提取，支持多种算法，可设置关键词数量。' },
        { slug: 'fudan-similarity', name: '文本相似度', description: '文本相似度计算', downloads: 3200, category: 'analysis', detail: '文本相似度计算，支持多种相似度算法，语义相似度。' },
        { slug: 'fudan-correct', name: '文本纠错', description: '语法错误纠正', downloads: 3000, category: 'analysis', detail: '文本纠错工具，检测语法错误、拼写错误，提供修改建议。' },
        { slug: 'fudan-topic', name: '主题模型', description: '主题挖掘分析', downloads: 2800, category: 'analysis', detail: '主题模型分析，支持LDA等多种算法，主题演化追踪。' },
        { slug: 'fudan-event', name: '事件抽取', description: '事件信息抽取', downloads: 2500, category: 'analysis', detail: '事件抽取工具，识别事件类型、参与者、时间地点等要素。' },
        { slug: 'fudan-relation', name: '关系抽取', description: '实体关系抽取', downloads: 2200, category: 'analysis', detail: '实体关系抽取，支持多种关系类型，关系置信度评估。' }
      ],
      xaapi: [
        { slug: 'self-improving-agent', name: '记忆升级神器', description: '让AI记住你的偏好，越用越懂你', downloads: 30000, category: 'assistant', detail: '自我进化智能体，自动学习用户偏好和使用习惯，持续优化响应质量，支持长期记忆和个性化定制。' },
        { slug: 'web-search-skill', name: '联网搜索', description: '让AI帮你搜资料、整信息', downloads: 28000, category: 'search', detail: '智能联网搜索，支持多搜索引擎聚合，自动过滤广告，提取关键信息，生成结构化摘要。' },
        { slug: 'email-auto-handler', name: '邮件自动处理', description: '自动分类邮件、生成回复', downloads: 25000, category: 'communication', detail: '智能邮件处理，自动分类归档，智能回复生成，重要邮件提醒，支持多邮箱管理。' },
        { slug: 'browser-automation', name: '浏览器自动化', description: '网页自动操作和数据采集', downloads: 22000, category: 'automation', detail: '浏览器自动化技能，支持网页操作、表单填写、数据采集、截图等，可自定义脚本。' },
        { slug: 'document-processor', name: '文档处理大师', description: 'PDF/Word/Excel智能处理', downloads: 20000, category: 'productivity', detail: '多格式文档处理，支持PDF转换、Word编辑、Excel分析，智能提取表格和文字。' },
        { slug: 'code-assistant', name: '编程助手', description: '代码生成、调试、优化', downloads: 18000, category: 'development', detail: 'AI编程助手，支持代码生成、重构、调试，代码审查，支持多种编程语言。' },
        { slug: 'meeting-assistant', name: '会议助手', description: '会议记录、纪要生成', downloads: 16000, category: 'productivity', detail: '智能会议助手，自动录音转文字，提取会议要点，生成会议纪要，支持多人识别。' },
        { slug: 'translation-pro', name: '专业翻译', description: '多语言专业翻译', downloads: 15000, category: 'communication', detail: '专业翻译技能，支持100+语言，专业术语库，文档批量翻译，保持格式不变。' },
        { slug: 'data-visualization', name: '数据可视化', description: '图表生成、数据分析', downloads: 14000, category: 'analysis', detail: '数据可视化工具，自动生成专业图表，支持多种图表类型，数据分析和趋势预测。' },
        { slug: 'calendar-sync', name: '日程同步', description: '多平台日程管理', downloads: 12000, category: 'productivity', detail: '多平台日程同步，支持Google日历、Outlook、钉钉等，智能提醒和冲突检测。' },
        { slug: 'note-organizer', name: '笔记整理', description: '智能笔记分类和检索', downloads: 11000, category: 'productivity', detail: '智能笔记管理，自动分类标签，全文搜索，知识图谱关联，支持Markdown。' },
        { slug: 'task-automation', name: '任务自动化', description: '工作流程自动化', downloads: 10000, category: 'automation', detail: '工作流程自动化，支持定时任务、条件触发、多步骤流程，可视化流程编辑。' },
        { slug: 'image-generator', name: 'AI绘图', description: '文字生成图片', downloads: 9500, category: 'creative', detail: 'AI图像生成，支持多种风格，文字描述生成图片，图片编辑和优化。' },
        { slug: 'voice-assistant', name: '语音助手', description: '语音识别和合成', downloads: 9000, category: 'assistant', detail: '语音交互助手，支持语音识别、语音合成、声纹识别，多语言支持。' },
        { slug: 'file-organizer', name: '文件整理', description: '智能文件分类管理', downloads: 8500, category: 'productivity', detail: '智能文件管理，自动分类整理，重复文件检测，快速搜索，支持多种文件格式。' },
        { slug: 'api-tester', name: 'API测试', description: '接口调试和测试', downloads: 8000, category: 'development', detail: 'API测试工具，支持REST/GraphQL，自动生成测试用例，接口文档生成。' },
        { slug: 'social-media', name: '社交媒体', description: '多平台内容发布', downloads: 7500, category: 'communication', detail: '社交媒体管理，支持多平台发布，内容排版，定时发布，数据分析。' },
        { slug: 'knowledge-base', name: '知识库', description: '个人知识管理', downloads: 7000, category: 'knowledge', detail: '个人知识库管理，支持知识采集、分类、检索，知识图谱可视化。' },
        { slug: 'reminder-pro', name: '智能提醒', description: '多场景提醒管理', downloads: 6500, category: 'productivity', detail: '智能提醒系统，支持多种提醒类型，位置提醒，重复提醒，优先级管理。' },
        { slug: 'security-scanner', name: '安全扫描', description: '代码和文件安全检测', downloads: 6000, category: 'security', detail: '安全扫描工具，检测代码漏洞、敏感信息泄露，病毒扫描，安全报告生成。' }
      ]
    };
    
    const addCategoryName = (skills) => skills.map(s => ({
      ...s,
      categoryName: categoryNames[s.category] || s.category
    }));
    
    if (source === 'all') {
      const combined = [];
      for (const [src, skills] of Object.entries(allTrending)) {
        combined.push(...skills.map(s => ({ ...s, source: src })));
      }
      combined.sort((a, b) => b.downloads - a.downloads);
      return { 
        success: true, 
        skills: addCategoryName(combined.slice(0, 20)),
        bySource: {
          skillhub: addCategoryName(allTrending.skillhub),
          openclaw: addCategoryName(allTrending.openclaw),
          xaapi: addCategoryName(allTrending.xaapi),
          fudan: addCategoryName(allTrending.fudan)
        }
      };
    }
    
    const sourceData = allTrending[source];
    if (sourceData) {
      return { 
        success: true, 
        skills: addCategoryName(sourceData).map(s => ({ ...s, source })),
        source 
      };
    }
    
    return { success: false, skills: [], error: 'Unknown source' };
  }

  _parseSearchResult(text) {
    const skills = [];
    const lines = text.split('\n');
    let currentSkill = null;
    
    for (const line of lines) {
      const trimmed = line.trim();
      
      if (trimmed.startsWith('You can use') || trimmed.startsWith('---') || !trimmed) {
        continue;
      }
      
      const match = trimmed.match(/^([a-zA-Z0-9_-]+)\s+(.+)$/);
      if (match && !trimmed.startsWith('-')) {
        if (currentSkill) {
          skills.push(currentSkill);
        }
        currentSkill = {
          slug: match[1],
          name: match[2],
          description: '',
          version: ''
        };
      } else if (trimmed.startsWith('- ') && currentSkill) {
        currentSkill.description = trimmed.substring(2);
      } else if (trimmed.startsWith('- version:') && currentSkill) {
        currentSkill.version = trimmed.replace('- version:', '').trim();
      }
    }
    
    if (currentSkill) {
      skills.push(currentSkill);
    }
    
    return skills;
  }

  async installSkill(slug) {
    return new Promise((resolve) => {
      try {
        const sanitizedSlug = this.safeExecutor.sanitizeInput(slug);
        this.safeExecutor.safeExecSync(
          `${SKILLHUB_CLI} --dir ${this.installedPath} install ${sanitizedSlug}`,
          { timeout: 60000, cwd: path.dirname(SKILLHUB_CLI) }
        );
        
        const skill = this._loadInstalledSkill(slug);
        resolve({ success: true, slug, skill });
      } catch (error) {
        console.error('Skillhub install error:', error.message);
        resolve({ success: false, slug, error: error.message });
      }
    });
  }

  async uninstallSkill(slug) {
    const skillDir = path.join(this.installedPath, slug);
    if (!fs.existsSync(skillDir)) {
      return { success: false, error: '技能未安装' };
    }
    
    try {
      fs.rmSync(skillDir, { recursive: true, force: true });
      this.installedSkills.delete(slug);
      
      const bindings = this.loadBindings();
      for (const clawId of Object.keys(bindings)) {
        for (const agentId of Object.keys(bindings[clawId])) {
          bindings[clawId][agentId] = bindings[clawId][agentId].filter(s => s !== slug);
        }
      }
      fs.writeFileSync(this.bindingsPath, JSON.stringify(bindings, null, 2));
      
      return { success: true, slug };
    } catch (error) {
      return { success: false, slug, error: error.message };
    }
  }

  getInstalledSkills() {
    return Array.from(this.installedSkills.values());
  }

  getInstalledSkill(slug) {
    return this.installedSkills.get(slug) || null;
  }

  loadBindings() {
    try {
      return JSON.parse(fs.readFileSync(this.bindingsPath, 'utf8'));
    } catch (e) {
      return {};
    }
  }

  getSkillBindings(clawId, agentId) {
    const bindings = this.loadBindings();
    return bindings[clawId]?.[agentId] || [];
  }

  setSkillBindings(clawId, agentId, skills) {
    const bindings = this.loadBindings();
    if (!bindings[clawId]) bindings[clawId] = {};
    bindings[clawId][agentId] = skills;
    fs.writeFileSync(this.bindingsPath, JSON.stringify(bindings, null, 2));
    return { success: true, clawId, agentId, skills };
  }

  addSkillBinding(clawId, agentId, slug) {
    const bindings = this.loadBindings();
    if (!bindings[clawId]) bindings[clawId] = {};
    if (!bindings[clawId][agentId]) bindings[clawId][agentId] = [];
    if (!bindings[clawId][agentId].includes(slug)) {
      bindings[clawId][agentId].push(slug);
    }
    fs.writeFileSync(this.bindingsPath, JSON.stringify(bindings, null, 2));
    return { success: true, clawId, agentId, skills: bindings[clawId][agentId] };
  }

  removeSkillBinding(clawId, agentId, slug) {
    const bindings = this.loadBindings();
    if (bindings[clawId]?.[agentId]) {
      bindings[clawId][agentId] = bindings[clawId][agentId].filter(s => s !== slug);
    }
    fs.writeFileSync(this.bindingsPath, JSON.stringify(bindings, null, 2));
    return { success: true, clawId, agentId, skills: bindings[clawId]?.[agentId] || [] };
  }

  buildSkillInjectionPrompt(clawId, agentId) {
    const boundSkills = this.getSkillBindings(clawId, agentId);
    if (boundSkills.length === 0) return '';
    
    const prompts = [];
    for (const slug of boundSkills) {
      const skill = this.installedSkills.get(slug);
      if (skill && skill.prompt) {
        prompts.push(`\n### 技能: ${skill.name}\n${skill.prompt}`);
      }
    }
    
    if (prompts.length === 0) return '';
    
    return `\n\n## 可用技能\n以下是你可以使用的技能工具：\n${prompts.join('\n')}\n\n请根据用户需求，自然地使用这些技能来帮助用户。`;
  }

  getSkillhubCategories() {
    const categoryNames = {
      'productivity': '效率工具',
      'communication': '沟通协作',
      'search': '搜索查询',
      'development': '开发编程',
      'analysis': '数据分析',
      'finance': '金融财经',
      'assistant': '智能助手',
      'knowledge': '知识管理',
      'security': '安全防护',
      'automation': '自动化',
      'creative': '创意设计',
      'other': '其他'
    };
    
    try {
      const data = JSON.parse(fs.readFileSync(this.skillhubCategoriesPath, 'utf8'));
      const result = {};
      for (const [key, skills] of Object.entries(data)) {
        result[key] = skills;
      }
      return { categories: result, names: categoryNames };
    } catch (e) {
      return { categories: {}, names: categoryNames };
    }
  }

  detectInstallIntent(message) {
    const installPatterns = [
      { pattern: /安装[一个]?(.+?)技能/i, extract: 1 },
      { pattern: /install\s+(.+?)\s+skill/i, extract: 1 },
      { pattern: /帮我(找|安装|下载)[一个]?(.+?)(技能|skill)/i, extract: 2 },
      { pattern: /需要[一个]?(.+?)技能/i, extract: 1 },
      { pattern: /添加[一个]?(.+?)技能/i, extract: 1 },
      { pattern: /skillhub\s+(?:search|install)\s+(.+)/i, extract: 1 }
    ];
    
    for (const { pattern, extract } of installPatterns) {
      const match = message.match(pattern);
      if (match) {
        let query = match[extract].trim();
        query = query.replace(/^[一个]/, '').trim();
        if (query) {
          return { intent: 'install', query };
        }
      }
    }
    
    return null;
  }

  async recordExecution(skillSlug, result) {
    if (this.evolutionEngine) {
      return this.evolutionEngine.analyzeExecution(skillSlug, result);
    }
    return null;
  }

  async searchCloudSkills(query, options = {}) {
    if (!this.cloudSearch) {
      return { success: false, error: '云端社区未初始化', local: [], cloud: [], combined: [] };
    }
    
    try {
      const result = await this.cloudSearch.search(query, options);
      return { 
        success: true, 
        local: result.local || [], 
        cloud: result.cloud || [], 
        combined: result.combined || [] 
      };
    } catch (error) {
      return { success: false, error: error.message, local: [], cloud: [], combined: [] };
    }
  }

  async downloadCloudSkill(cloudSkillId) {
    if (!this.cloudSync) {
      return { success: false, error: '云端同步未初始化' };
    }
    
    return this.cloudSync.downloadSkill(cloudSkillId);
  }

  async uploadEvolvedSkill(skillSlug, options = {}) {
    if (!this.cloudSync) {
      return { success: false, error: '云端同步未初始化' };
    }
    
    return this.cloudSync.uploadSkill(skillSlug, options);
  }

  getEvolutionStats(skillSlug) {
    if (!this.evolutionEngine) {
      return null;
    }
    return this.evolutionEngine.getStats(skillSlug);
  }

  async triggerEvolution(skillSlug, type, reason) {
    if (!this.evolutionEngine) {
      return { success: false, error: '进化引擎未初始化' };
    }
    return this.evolutionEngine.triggerEvolution(skillSlug, type, reason);
  }

  async getSkillHealth(skillSlug) {
    if (!this.evolutionEngine?.qualityMonitor) {
      return null;
    }
    return this.evolutionEngine.qualityMonitor.getSkillHealth(skillSlug);
  }

  async getEvolutionDashboard() {
    if (!this.evolutionEngine?.qualityMonitor) {
      return null;
    }
    return this.evolutionEngine.qualityMonitor.getDashboard();
  }

  async rollbackSkill(skillSlug, targetVersion) {
    if (!this.evolutionEngine) {
      return { success: false, error: '进化引擎未初始化' };
    }
    return this.evolutionEngine.rollback(skillSlug, targetVersion);
  }

  getVersionHistory(skillSlug, limit = 20) {
    if (!this.evolutionEngine?.storage) {
      return [];
    }
    return this.evolutionEngine.storage.getVersionHistory(skillSlug, limit);
  }

  isEvolutionEnabled() {
    return this.evolutionEngine?.isEnabled() || false;
  }

  setEvolutionEnabled(enabled) {
    if (this.evolutionEngine) {
      this.evolutionEngine.setEnabled(enabled);
    }
  }

  isCloudEnabled() {
    return this.cloudClient?.isEnabled() || false;
  }

  async getCloudTrending(limit = 10) {
    if (!this.cloudClient) {
      return { success: false, error: '云端社区未初始化' };
    }
    return this.cloudClient.getTrendingSkills(limit);
  }

  async getCloudCategories() {
    if (!this.cloudClient) {
      return { success: false, error: '云端社区未初始化' };
    }
    return this.cloudClient.getCategories();
  }

  reloadSkill(skillSlug) {
    return this._loadInstalledSkill(skillSlug);
  }

  reloadSkills() {
    this.installedSkills.clear();
    return this._loadInstalledSkills();
  }

  getAllInstalledSkills() {
    return Array.from(this.installedSkills.values());
  }

  getSkillsByCategory(category) {
    return Array.from(this.installedSkills.values())
      .filter(s => s.category === category);
  }
}

module.exports = {
  SkillsManager,
  SKILLS_PATH
};