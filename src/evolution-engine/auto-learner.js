const fs = require('fs');
const path = require('path');

class AutoLearner {
  constructor(storage, llmConfig, config = {}) {
    this.storage = storage;
    this.llmConfig = llmConfig;
    this.config = {
      minExecutions: 20,
      patternThreshold: 0.7,
      ...config
    };
    this.llmClient = null;
    this.skillsManager = null;
  }

  setLLMClient(client) {
    this.llmClient = client;
  }

  setSkillsManager(manager) {
    this.skillsManager = manager;
  }

  async learn(skillSlug) {
    console.log(`[AutoLearner] 开始学习技能: ${skillSlug}`);

    const skill = await this._getSkill(skillSlug);
    if (!skill) {
      return { success: false, error: `技能 ${skillSlug} 不存在` };
    }

    const metrics = await this.storage.getAggregatedMetrics(skillSlug);
    if (!metrics || metrics.total_executions < this.config.minExecutions) {
      return { success: false, error: `执行次数不足 ${this.config.minExecutions}` };
    }

    const patterns = await this.storage.getPatterns(skillSlug);
    const highConfidencePatterns = patterns.filter(
      p => p.occurrence_count >= 3 && p.success_rate >= this.config.patternThreshold
    );

    if (highConfidencePatterns.length === 0) {
      return { success: false, error: '没有足够的高置信度模式' };
    }

    const analysis = await this._analyzePatterns(skill, highConfidencePatterns);
    console.log(`[AutoLearner] 模式分析: ${analysis.summary}`);

    const newSkillSuggestion = await this._generateNewSkill(skill, analysis);
    
    if (!newSkillSuggestion) {
      return { success: false, error: '无法生成新技能建议' };
    }

    await this.storage.recordEvolution({
      skillSlug,
      type: 'LEARN',
      triggerReason: analysis.summary,
      beforeContent: skill.content,
      afterContent: newSkillSuggestion.content,
      success: true,
      tokensUsed: newSkillSuggestion.tokensUsed || 0
    });

    console.log(`[AutoLearner] 技能 ${skillSlug} 学习完成`);

    return {
      success: true,
      suggestion: newSkillSuggestion,
      summary: analysis.summary
    };
  }

  async suggestNewSkill(skillSlug) {
    const skill = await this._getSkill(skillSlug);
    if (!skill) {
      return null;
    }

    const patterns = await this.storage.getPatterns(skillSlug);
    const executions = await this.storage.getRecentExecutions(skillSlug, 50);

    const analysis = await this._analyzeForNewSkill(skill, patterns, executions);
    
    if (!analysis.shouldCreate) {
      return null;
    }

    const newSkill = await this._generateNewSkillFromAnalysis(analysis);
    return newSkill;
  }

  async _getSkill(skillSlug) {
    if (!this.skillsManager) {
      return null;
    }

    const skill = this.skillsManager.getInstalledSkill(skillSlug);
    if (!skill) {
      return null;
    }

    const skillPath = skill.path;
    const skillMdPath = path.join(skillPath, 'SKILL.md');
    
    if (!fs.existsSync(skillMdPath)) {
      return null;
    }

    const content = fs.readFileSync(skillMdPath, 'utf8');
    
    return {
      slug: skillSlug,
      name: skill.name,
      description: skill.description,
      content,
      path: skillPath
    };
  }

  async _analyzePatterns(skill, patterns) {
    const patternGroups = {};
    
    for (const pattern of patterns) {
      const type = pattern.pattern_type;
      if (!patternGroups[type]) {
        patternGroups[type] = [];
      }
      patternGroups[type].push(pattern);
    }

    const insights = [];
    
    for (const [type, group] of Object.entries(patternGroups)) {
      const avgSuccessRate = group.reduce((sum, p) => sum + p.success_rate, 0) / group.length;
      const totalOccurrences = group.reduce((sum, p) => sum + p.occurrence_count, 0);
      
      insights.push({
        type,
        count: group.length,
        avgSuccessRate,
        totalOccurrences,
        patterns: group.slice(0, 3)
      });
    }

    const summary = `发现 ${patterns.length} 个模式，${insights.length} 种类型`;

    return {
      summary,
      insights,
      patternCount: patterns.length
    };
  }

  async _analyzeForNewSkill(skill, patterns, executions) {
    const successfulExecutions = executions.filter(e => e.success);
    
    const commonInputs = this._findCommonPatterns(
      successfulExecutions.map(e => e.input_summary).filter(Boolean)
    );

    const commonOutputs = this._findCommonPatterns(
      successfulExecutions.map(e => e.output_summary).filter(Boolean)
    );

    const shouldCreate = commonInputs.length > 0 || commonOutputs.length > 0;

    return {
      shouldCreate,
      commonInputs,
      commonOutputs,
      successRate: successfulExecutions.length / executions.length,
      executionCount: executions.length
    };
  }

  _findCommonPatterns(items) {
    const patterns = {};
    
    for (const item of items) {
      const words = item.toLowerCase().split(/\s+/);
      for (const word of words) {
        if (word.length > 3) {
          patterns[word] = (patterns[word] || 0) + 1;
        }
      }
    }

    return Object.entries(patterns)
      .filter(([_, count]) => count >= 2)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([word, count]) => ({ word, count }));
  }

  async _generateNewSkill(skill, analysis) {
    const prompt = this._buildLearnPrompt(skill, analysis);
    
    try {
      const llmResponse = await this._callLLM(prompt);
      
      return {
        content: llmResponse.content,
        tokensUsed: llmResponse.tokensUsed || 0,
        summary: analysis.summary
      };
    } catch (error) {
      console.error('[AutoLearner] LLM 调用失败:', error);
      return null;
    }
  }

  async _generateNewSkillFromAnalysis(analysis) {
    const prompt = `基于以下分析，建议一个新的技能：

## 分析结果
- 成功执行次数: ${analysis.executionCount}
- 成功率: ${(analysis.successRate * 100).toFixed(1)}%
- 常见输入模式: ${analysis.commonInputs.map(p => p.word).join(', ')}
- 常见输出模式: ${analysis.commonOutputs.map(p => p.word).join(', ')}

## 任务
请生成一个 SKILL.md 格式的技能建议，包括：
1. 技能名称
2. 技能描述
3. 技能提示词

请直接输出 SKILL.md 内容。`;

    try {
      const llmResponse = await this._callLLM(prompt);
      
      return {
        content: llmResponse.content,
        tokensUsed: llmResponse.tokensUsed || 0
      };
    } catch (error) {
      console.error('[AutoLearner] LLM 调用失败:', error);
      return null;
    }
  }

  _buildLearnPrompt(skill, analysis) {
    return `你是一个技能学习专家。请基于以下模式分析优化技能。

## 当前技能
- 名称: ${skill.name}
- 描述: ${skill.description}

## 当前内容
\`\`\`
${skill.content}
\`\`\`

## 模式分析
${analysis.insights.map((insight, i) => `
### ${i + 1}. ${insight.type}
- 数量: ${insight.count}
- 平均成功率: ${(insight.avgSuccessRate * 100).toFixed(1)}%
- 总出现次数: ${insight.totalOccurrences}
`).join('\n')}

## 任务
请基于这些模式优化技能，使其更好地处理常见情况。

优化要求:
1. 整合高置信度模式
2. 添加模式匹配逻辑
3. 优化处理流程
4. 提高成功率

请直接输出优化后的技能内容。`;
  }

  async _callLLM(prompt) {
    if (this.llmClient) {
      return this.llmClient.chat(prompt);
    }

    const fetch = require('node-fetch');
    
    const response = await fetch(`${this.llmConfig.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${this.llmConfig.apiKey}`
      },
      body: JSON.stringify({
        model: this.llmConfig.model,
        messages: [
          { role: 'user', content: prompt }
        ],
        temperature: 0.7,
        max_tokens: 4000
      })
    });

    if (!response.ok) {
      throw new Error(`LLM API 错误: ${response.status}`);
    }

    const data = await response.json();
    
    return {
      content: data.choices?.[0]?.message?.content || '',
      tokensUsed: data.usage?.total_tokens || 0
    };
  }
}

module.exports = { AutoLearner };
