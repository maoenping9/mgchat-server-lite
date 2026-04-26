/**
 * Prompt Template Manager - 提示词模板管理模块 - Lite版本
 * 管理提示词模板的创建、存储、搜索和智能推荐
 */

const fs = require('fs');
const path = require('path');

const PROMPTS_PATH = process.env.PROMPTS_PATH || '/mnt/mep/mgchat/storage-lite/prompts';

const DEFAULT_CATEGORIES = [
  { id: 'cooking', name: '烹饪美食', icon: '🍳' },
  { id: 'coding', name: '编程开发', icon: '💻' },
  { id: 'writing', name: '写作创作', icon: '✍️' },
  { id: 'analysis', name: '数据分析', icon: '📊' },
  { id: 'learning', name: '学习教育', icon: '📚' },
  { id: 'travel', name: '旅行出行', icon: '✈️' },
  { id: 'health', name: '健康医疗', icon: '🏥' },
  { id: 'finance', name: '财务理财', icon: '💰' },
  { id: 'assistant', name: '日常助手', icon: '🤖' },
  { id: 'other', name: '其他', icon: '📌' }
];

const DEFAULT_CONFIG = {
  templateMatchThreshold: 0.6,
  webSearchResults: 5,
  weights: {
    template: 0.4,
    webSearch: 0.35,
    llm: 0.25
  },
  autoSave: true,
  autoSaveThreshold: 0.7,
  maxTemplates: 1000,
  maxTemplatesPerCategory: 200
};

class PromptTemplateManager {
  constructor(promptsPath = PROMPTS_PATH) {
    this.promptsPath = promptsPath;
    this.templatesPath = path.join(promptsPath, 'templates');
    this.categoriesPath = path.join(promptsPath, 'categories.json');
    this.configPath = path.join(promptsPath, 'config.json');
    this.initialized = false;
    this.config = DEFAULT_CONFIG;
    this.categories = DEFAULT_CATEGORIES;
  }

  async init() {
    if (!fs.existsSync(this.promptsPath)) {
      fs.mkdirSync(this.promptsPath, { recursive: true });
    }
    if (!fs.existsSync(this.templatesPath)) {
      fs.mkdirSync(this.templatesPath, { recursive: true });
    }
    if (!fs.existsSync(this.categoriesPath)) {
      fs.writeFileSync(this.categoriesPath, JSON.stringify({ categories: DEFAULT_CATEGORIES }, null, 2));
    }
    if (!fs.existsSync(this.configPath)) {
      fs.writeFileSync(this.configPath, JSON.stringify(DEFAULT_CONFIG, null, 2));
    }

    this.config = this._loadConfig();
    this.categories = this._loadCategories();
    
    await this._initDefaultTemplates();
    this.initialized = true;
    return this;
  }

  _loadConfig() {
    try {
      const data = fs.readFileSync(this.configPath, 'utf8');
      return { ...DEFAULT_CONFIG, ...JSON.parse(data) };
    } catch (error) {
      return DEFAULT_CONFIG;
    }
  }

  _loadCategories() {
    try {
      const data = fs.readFileSync(this.categoriesPath, 'utf8');
      return JSON.parse(data).categories || DEFAULT_CATEGORIES;
    } catch (error) {
      return DEFAULT_CATEGORIES;
    }
  }

  saveConfig(updates) {
    this.config = { ...this.config, ...updates };
    fs.writeFileSync(this.configPath, JSON.stringify(this.config, null, 2));
    return this.config;
  }

  async _initDefaultTemplates() {
    const defaultTemplates = [
      {
        id: 'tpl-code-review',
        name: '代码审查',
        originalInput: '帮我审查代码',
        enhancedPrompt: '请对以下代码进行全面审查，包括：\n1. 代码质量和可读性\n2. 潜在的bug和安全问题\n3. 性能优化建议\n4. 最佳实践建议\n\n请提供具体的改进建议和示例代码。',
        category: 'coding',
        tags: ['代码', '审查', 'review', '优化'],
        keywords: ['代码', '审查', 'review', '检查', 'bug'],
        source: 'system',
        usageCount: 0,
        rating: null
      },
      {
        id: 'tpl-translate',
        name: '翻译服务',
        originalInput: '翻译这段话',
        enhancedPrompt: '请将以下内容翻译成目标语言，要求：\n1. 准确传达原文含义\n2. 符合目标语言的表达习惯\n3. 保持原文的语气和风格\n\n如有专业术语，请提供注释说明。',
        category: 'assistant',
        tags: ['翻译', 'translate', '语言'],
        keywords: ['翻译', 'translate', '中译英', '英译中'],
        source: 'system',
        usageCount: 0,
        rating: null
      },
      {
        id: 'tpl-explain',
        name: '知识解释',
        originalInput: '解释一下',
        enhancedPrompt: '请详细解释以下概念/问题，要求：\n1. 用通俗易懂的语言\n2. 提供具体例子\n3. 说明应用场景\n4. 列出相关知识点\n\n请从基础概念开始，逐步深入。',
        category: 'learning',
        tags: ['解释', '说明', '知识', '学习'],
        keywords: ['什么是', '解释', '说明', '什么是', '怎么理解'],
        source: 'system',
        usageCount: 0,
        rating: null
      },
      {
        id: 'tpl-recipe',
        name: '菜谱查询',
        originalInput: '怎么做菜',
        enhancedPrompt: '请提供详细的菜谱说明，包括：\n1. 所需食材清单（含用量）\n2. 详细步骤说明\n3. 烹饪技巧和注意事项\n4. 常见问题和解决方案\n\n请确保步骤清晰，适合新手操作。',
        category: 'cooking',
        tags: ['菜谱', '烹饪', '做饭', '美食'],
        keywords: ['怎么做', '菜谱', '做法', '烹饪'],
        source: 'system',
        usageCount: 0,
        rating: null
      },
      {
        id: 'tpl-doc-write',
        name: '文档写作',
        originalInput: '帮我写文档',
        enhancedPrompt: '请帮我撰写文档，要求：\n1. 结构清晰，层次分明\n2. 语言简洁专业\n3. 包含必要的示例\n4. 符合文档规范\n\n请先确认文档类型和目标读者，然后开始撰写。',
        category: 'writing',
        tags: ['文档', '写作', '撰写'],
        keywords: ['文档', '写文档', '撰写', '生成文档'],
        source: 'system',
        usageCount: 0,
        rating: null
      }
    ];

    for (const template of defaultTemplates) {
      const templatePath = path.join(this.templatesPath, `${template.id}.json`);
      if (!fs.existsSync(templatePath)) {
        template.createdAt = new Date().toISOString();
        template.updatedAt = new Date().toISOString();
        fs.writeFileSync(templatePath, JSON.stringify(template, null, 2));
      }
    }
  }

  getCategories() {
    return this.categories;
  }

  addCategory(category) {
    const newCategory = {
      id: category.id || `cat-${Date.now()}`,
      name: category.name,
      icon: category.icon || '📁',
      createdAt: new Date().toISOString()
    };
    this.categories.push(newCategory);
    fs.writeFileSync(this.categoriesPath, JSON.stringify({ categories: this.categories }, null, 2));
    return newCategory;
  }

  getTemplates(options = {}) {
    const { category, limit, offset, sortBy = 'usageCount', sortOrder = 'desc' } = options;
    const templates = [];
    
    try {
      const files = fs.readdirSync(this.templatesPath).filter(f => f.endsWith('.json'));
      
      for (const file of files) {
        try {
          const template = JSON.parse(fs.readFileSync(path.join(this.templatesPath, file), 'utf8'));
          if (!category || template.category === category) {
            templates.push(template);
          }
        } catch (e) {
          // skip invalid files
        }
      }
    } catch (error) {
      return [];
    }

    templates.sort((a, b) => {
      const aVal = a[sortBy] || 0;
      const bVal = b[sortBy] || 0;
      return sortOrder === 'desc' ? bVal - aVal : aVal - bVal;
    });

    const start = offset || 0;
    const end = limit ? start + limit : undefined;
    return templates.slice(start, end);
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
    const id = template.id || `tpl-${Date.now()}`;
    const newTemplate = {
      id,
      name: template.name || '未命名模板',
      originalInput: template.originalInput || '',
      enhancedPrompt: template.enhancedPrompt || '',
      category: template.category || 'other',
      tags: template.tags || [],
      keywords: template.keywords || [],
      searchQuery: template.searchQuery || '',
      source: template.source || 'user-created',
      usageCount: 0,
      rating: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    const templatePath = path.join(this.templatesPath, `${id}.json`);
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

  recordUsage(templateId) {
    const template = this.getTemplate(templateId);
    if (template) {
      template.usageCount = (template.usageCount || 0) + 1;
      template.lastUsedAt = new Date().toISOString();
      const templatePath = path.join(this.templatesPath, `${templateId}.json`);
      fs.writeFileSync(templatePath, JSON.stringify(template, null, 2));
    }
    return template;
  }

  searchTemplates(query, options = {}) {
    const { limit = 10, category } = options;
    const templates = this.getTemplates({ category });
    const queryLower = query.toLowerCase();
    const results = [];

    for (const template of templates) {
      let score = 0;
      const matchedKeywords = [];
      const matchedTags = [];

      for (const keyword of template.keywords || []) {
        if (keyword.toLowerCase().includes(queryLower) || queryLower.includes(keyword.toLowerCase())) {
          score += 3;
          matchedKeywords.push(keyword);
        }
      }

      for (const tag of template.tags || []) {
        if (tag.toLowerCase().includes(queryLower) || queryLower.includes(tag.toLowerCase())) {
          score += 2;
          matchedTags.push(tag);
        }
      }

      if (template.name && template.name.toLowerCase().includes(queryLower)) {
        score += 5;
      }

      if (template.originalInput && template.originalInput.toLowerCase().includes(queryLower)) {
        score += 2;
      }

      if (template.enhancedPrompt && template.enhancedPrompt.toLowerCase().includes(queryLower)) {
        score += 1;
      }

      if (score > 0) {
        results.push({
          template,
          score,
          matchedKeywords,
          matchedTags,
          confidence: Math.min(score / 15, 1)
        });
      }
    }

    results.sort((a, b) => b.score - a.score);
    return results.slice(0, limit);
  }

  calculateRelevance(template, userInput) {
    let score = 0;
    const inputLower = userInput.toLowerCase();

    for (const keyword of template.keywords || []) {
      if (inputLower.includes(keyword.toLowerCase())) {
        score += 3;
      }
    }

    for (const tag of template.tags || []) {
      if (inputLower.includes(tag.toLowerCase())) {
        score += 2;
      }
    }

    const usageBonus = Math.min((template.usageCount || 0) / 10, 1) * 20;
    score += usageBonus;

    if (template.rating) {
      score += (template.rating / 5) * 20;
    }

    return {
      score,
      confidence: Math.min(score / 50, 1)
    };
  }

  findBestMatch(userInput, options = {}) {
    const templates = this.getTemplates();
    let bestMatch = null;
    let bestScore = 0;

    for (const template of templates) {
      const relevance = this.calculateRelevance(template, userInput);
      if (relevance.score > bestScore && relevance.confidence >= this.config.templateMatchThreshold) {
        bestScore = relevance.score;
        bestMatch = {
          template,
          ...relevance
        };
      }
    }

    return bestMatch;
  }

  formatSearchResultsForPrompt(searchResults, query) {
    if (!searchResults || searchResults.length === 0) {
      return '';
    }

    const lines = [`【网络搜索结果：${query}】\n`];
    
    searchResults.forEach((result, index) => {
      lines.push(`${index + 1}. ${result.title}`);
      if (result.snippet || result.summary) {
        lines.push(`   ${result.snippet || result.summary}`);
      }
      lines.push(`   来源: ${result.url}`);
      lines.push('');
    });

    return lines.join('\n');
  }

  generateEnhancedPrompt(originalInput, searchResults, template = null) {
    let enhancedPrompt = '';

    if (template) {
      enhancedPrompt = template.enhancedPrompt;
    } else {
      enhancedPrompt = `请针对以下问题提供详细回答：\n\n"${originalInput}"\n\n`;
    }

    if (searchResults && searchResults.length > 0) {
      enhancedPrompt += '\n\n【参考信息】\n';
      enhancedPrompt += this.formatSearchResultsForPrompt(searchResults, originalInput);
      enhancedPrompt += '\n请结合以上参考信息，提供准确、详细的回答。如引用具体信息，请注明来源。';
    }

    return enhancedPrompt;
  }

  autoSaveTemplate(originalInput, enhancedPrompt, options = {}) {
    if (!this.config.autoSave) return null;

    const keywords = this._extractKeywords(originalInput);
    const suggestedCategory = this._suggestCategory(originalInput, keywords);

    const template = this.createTemplate({
      name: originalInput.slice(0, 50),
      originalInput,
      enhancedPrompt,
      category: options.category || suggestedCategory,
      keywords,
      tags: options.tags || keywords.slice(0, 5),
      searchQuery: options.searchQuery || originalInput,
      source: 'auto-generated'
    });

    return template;
  }

  _extractKeywords(text) {
    const stopWords = new Set(['的', '了', '是', '在', '我', '有', '和', '就', '不', '人', '都', '一', '一个', '上', '也', '很', '到', '说', '要', '去', '你', '会', '着', '没有', '看', '好', '自己', '这', '那', '什么', '怎么', '如何', '为什么']);
    
    const words = text.split(/[\s,，。！？、；：""''（）【】《》\n]+/)
      .filter(w => w.length > 1 && !stopWords.has(w));
    
    const uniqueWords = [...new Set(words)];
    return uniqueWords.slice(0, 10);
  }

  _suggestCategory(text, keywords) {
    const textLower = text.toLowerCase();
    const categoryKeywords = {
      cooking: ['菜谱', '做法', '烹饪', '食材', '美食', '做饭', '怎么煮', '怎么炒'],
      coding: ['代码', '编程', '程序', 'bug', '函数', '算法', '开发', '调试', 'review'],
      writing: ['写作', '文章', '文档', '撰写', '写', '文案', '报告'],
      analysis: ['分析', '数据', '统计', '报表', '图表', '趋势'],
      learning: ['学习', '解释', '什么是', '怎么理解', '教程', '入门'],
      travel: ['旅游', '旅行', '景点', '攻略', '酒店', '机票'],
      health: ['健康', '医疗', '症状', '药物', '治疗', '医生'],
      finance: ['理财', '投资', '股票', '基金', '财务', '赚钱'],
      assistant: ['翻译', '转换', '计算', '提醒', '日程', '安排']
    };

    for (const [category, words] of Object.entries(categoryKeywords)) {
      for (const word of words) {
        if (textLower.includes(word) || keywords.some(k => k.includes(word))) {
          return category;
        }
      }
    }

    return 'other';
  }

  getStats() {
    const templates = this.getTemplates();
    const categoryCount = {};
    
    templates.forEach(t => {
      categoryCount[t.category] = (categoryCount[t.category] || 0) + 1;
    });

    return {
      totalTemplates: templates.length,
      categoryCount,
      totalUsage: templates.reduce((sum, t) => sum + (t.usageCount || 0), 0),
      avgRating: templates.filter(t => t.rating).length > 0 
        ? templates.filter(t => t.rating).reduce((sum, t) => sum + t.rating, 0) / templates.filter(t => t.rating).length 
        : null
    };
  }
}

module.exports = {
  PromptTemplateManager,
  PROMPTS_PATH,
  DEFAULT_CATEGORIES,
  DEFAULT_CONFIG
};