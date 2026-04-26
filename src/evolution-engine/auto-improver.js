const fs = require('fs');
const path = require('path');

class AutoImprover {
  constructor(storage, llmConfig, config = {}) {
    this.storage = storage;
    this.llmConfig = llmConfig;
    this.config = {
      minExecutions: 10,
      minSuccessRate: 0.8,
      cooldownMinutes: 120,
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

  async improve(skillSlug) {
    console.log(`[AutoImprover] 开始改进技能: ${skillSlug}`);

    const skill = await this._getSkill(skillSlug);
    if (!skill) {
      return { success: false, error: `技能 ${skillSlug} 不存在` };
    }

    const metrics = await this.storage.getAggregatedMetrics(skillSlug);
    if (!metrics || metrics.total_executions < this.config.minExecutions) {
      return { success: false, error: `执行次数不足 ${this.config.minExecutions}` };
    }

    if (metrics.avg_success_rate < this.config.minSuccessRate) {
      return { success: false, error: `成功率 ${metrics.avg_success_rate} 低于阈值 ${this.config.minSuccessRate}` };
    }

    const lastImprove = await this._getLastImproveTime(skillSlug);
    if (lastImprove) {
      const cooldownMs = this.config.cooldownMinutes * 60 * 1000;
      const timeSinceLastImprove = Date.now() - new Date(lastImprove).getTime();
      if (timeSinceLastImprove < cooldownMs) {
        return { success: false, error: '冷却期内' };
      }
    }

    const successfulExecutions = await this._getSuccessfulExecutions(skillSlug);
    const patterns = await this.storage.getPatterns(skillSlug);

    const analysis = await this._analyzeSuccessPatterns(skill, successfulExecutions, patterns);
    console.log(`[AutoImprover] 成功模式分析: ${analysis.summary}`);

    const improvePrompt = this._buildImprovePrompt(skill, analysis);
    
    let improvedContent;
    let tokensUsed = 0;
    
    try {
      const llmResponse = await this._callLLM(improvePrompt);
      improvedContent = llmResponse.content;
      tokensUsed = llmResponse.tokensUsed || 0;
    } catch (error) {
      console.error('[AutoImprover] LLM 调用失败:', error);
      
      await this.storage.recordEvolution({
        skillSlug,
        type: 'IMPROVE',
        triggerReason: analysis.summary,
        beforeContent: skill.content,
        afterContent: null,
        success: false,
        errorMessage: error.message,
        tokensUsed: 0
      });
      
      return { success: false, error: error.message };
    }

    if (!improvedContent) {
      return { success: false, error: 'LLM 未返回改进内容' };
    }

    const version = await this.storage.createVersion({
      skillSlug,
      content: improvedContent,
      changeSummary: `AUTO-IMPROVE: ${analysis.summary}`,
      changeType: 'IMPROVE'
    });

    await this._updateSkillFile(skillSlug, improvedContent);

    await this.storage.recordEvolution({
      skillSlug,
      type: 'IMPROVE',
      triggerReason: analysis.summary,
      beforeContent: skill.content,
      afterContent: improvedContent,
      success: true,
      tokensUsed
    });

    console.log(`[AutoImprover] 技能 ${skillSlug} 改进完成, 版本: ${version.version}`);

    return {
      success: true,
      version: version.version,
      summary: analysis.summary,
      tokensUsed
    };
  }

  async analyze(skillSlug, executionResult) {
    const patterns = await this._extractPatterns(skillSlug, executionResult);
    
    for (const pattern of patterns) {
      await this.storage.savePattern({
        skillSlug,
        patternType: pattern.type,
        patternData: pattern.data,
        successRate: executionResult.success ? 1.0 : 0.0
      });
    }

    return patterns;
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

  async _getSuccessfulExecutions(skillSlug, limit = 10) {
    const executions = await this.storage.getRecentExecutions(skillSlug, 50);
    return executions.filter(e => e.success).slice(0, limit);
  }

  async _analyzeSuccessPatterns(skill, executions, patterns) {
    const inputPatterns = [];
    const outputPatterns = [];

    for (const execution of executions) {
      if (execution.input_summary) {
        inputPatterns.push(execution.input_summary.substring(0, 100));
      }
      if (execution.output_summary) {
        outputPatterns.push(execution.output_summary.substring(0, 100));
      }
    }

    const commonPatterns = patterns
      .filter(p => p.occurrence_count >= 2)
      .sort((a, b) => b.occurrence_count - a.occurrence_count)
      .slice(0, 5);

    const summary = `分析 ${executions.length} 次成功执行，发现 ${commonPatterns.length} 个常见模式`;

    return {
      summary,
      inputPatterns,
      outputPatterns,
      commonPatterns,
      executionCount: executions.length
    };
  }

  async _extractPatterns(skillSlug, executionResult) {
    const patterns = [];

    if (executionResult.inputSummary) {
      patterns.push({
        type: 'input',
        data: { summary: executionResult.inputSummary.substring(0, 200) }
      });
    }

    if (executionResult.outputSummary) {
      patterns.push({
        type: 'output',
        data: { summary: executionResult.outputSummary.substring(0, 200) }
      });
    }

    if (executionResult.durationMs && executionResult.durationMs < 5000) {
      patterns.push({
        type: 'efficiency',
        data: { fastExecution: true, duration: executionResult.durationMs }
      });
    }

    return patterns;
  }

  _buildImprovePrompt(skill, analysis) {
    return `你是一个技能优化专家。请分析以下技能的成功模式并提供优化版本。

## 技能信息
- 名称: ${skill.name}
- 描述: ${skill.description}

## 当前技能内容
\`\`\`
${skill.content}
\`\`\`

## 成功分析
- 成功执行次数: ${analysis.executionCount}
- 常见模式:
${analysis.commonPatterns.map((p, i) => `${i + 1}. ${p.pattern_type}: ${JSON.stringify(p.pattern_data).substring(0, 100)}`).join('\n')}

## 输入模式示例
${analysis.inputPatterns.slice(0, 3).map((p, i) => `${i + 1}. ${p}`).join('\n')}

## 输出模式示例
${analysis.outputPatterns.slice(0, 3).map((p, i) => `${i + 1}. ${p}`).join('\n')}

## 任务
请基于成功模式优化技能，使其更高效、更准确。

优化要求:
1. 保持核心功能不变
2. 强化成功模式
3. 添加更多有用的示例
4. 优化提示词结构
5. 提高响应效率

请直接输出优化后的技能内容，不要包含任何解释或注释。`;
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
        temperature: 0.5,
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

  async _updateSkillFile(skillSlug, content) {
    if (!this.skillsManager) {
      return false;
    }

    const skill = this.skillsManager.getInstalledSkill(skillSlug);
    if (!skill) {
      return false;
    }

    const skillPath = skill.path;
    const skillMdPath = path.join(skillPath, 'SKILL.md');
    
    fs.writeFileSync(skillMdPath, content, 'utf8');
    
    if (this.skillsManager.reloadSkill) {
      this.skillsManager.reloadSkill(skillSlug);
    }

    return true;
  }

  async _getLastImproveTime(skillSlug) {
    const evolutions = await this.storage.getRecentEvolutions(skillSlug, 10);
    const lastImprove = evolutions.find(e => e.evolution_type === 'IMPROVE' && e.success);
    return lastImprove?.created_at || null;
  }

  async canImprove(skillSlug) {
    const metrics = await this.storage.getAggregatedMetrics(skillSlug);
    if (!metrics || metrics.total_executions < this.config.minExecutions) {
      return { canImprove: false, reason: `执行次数不足` };
    }

    if (metrics.avg_success_rate < this.config.minSuccessRate) {
      return { canImprove: false, reason: `成功率不足` };
    }

    const lastImprove = await this._getLastImproveTime(skillSlug);
    if (lastImprove) {
      const cooldownMs = this.config.cooldownMinutes * 60 * 1000;
      const timeSinceLastImprove = Date.now() - new Date(lastImprove).getTime();
      if (timeSinceLastImprove < cooldownMs) {
        return { canImprove: false, reason: '冷却期内' };
      }
    }

    return { canImprove: true };
  }
}

module.exports = { AutoImprover };
