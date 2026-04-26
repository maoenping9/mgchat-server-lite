const fs = require('fs');
const path = require('path');

class AutoFixer {
  constructor(storage, llmConfig, config = {}) {
    this.storage = storage;
    this.llmConfig = llmConfig;
    this.config = {
      maxAttempts: 3,
      cooldownMinutes: 60,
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

  async fix(skillSlug, executionResult = null) {
    console.log(`[AutoFixer] 开始修复技能: ${skillSlug}`);

    const skill = await this._getSkill(skillSlug);
    if (!skill) {
      return { success: false, error: `技能 ${skillSlug} 不存在` };
    }

    const recentFailures = await this._getRecentFailures(skillSlug);
    if (recentFailures.length === 0) {
      return { success: false, error: '没有失败记录，无需修复' };
    }

    const analysis = await this._analyzeFailures(skill, recentFailures);
    console.log(`[AutoFixer] 失败分析: ${analysis.summary}`);

    const fixPrompt = this._buildFixPrompt(skill, analysis);
    
    let fixedContent;
    let tokensUsed = 0;
    
    try {
      const llmResponse = await this._callLLM(fixPrompt);
      fixedContent = llmResponse.content;
      tokensUsed = llmResponse.tokensUsed || 0;
    } catch (error) {
      console.error('[AutoFixer] LLM 调用失败:', error);
      
      await this.storage.recordEvolution({
        skillSlug,
        type: 'FIX',
        triggerReason: analysis.summary,
        beforeContent: skill.content,
        afterContent: null,
        success: false,
        errorMessage: error.message,
        tokensUsed: 0
      });
      
      return { success: false, error: error.message };
    }

    if (!fixedContent) {
      return { success: false, error: 'LLM 未返回修复内容' };
    }

    const version = await this.storage.createVersion({
      skillSlug,
      content: fixedContent,
      changeSummary: `AUTO-FIX: ${analysis.summary}`,
      changeType: 'FIX'
    });

    await this._updateSkillFile(skillSlug, fixedContent);

    await this.storage.recordEvolution({
      skillSlug,
      type: 'FIX',
      triggerReason: analysis.summary,
      beforeContent: skill.content,
      afterContent: fixedContent,
      success: true,
      tokensUsed
    });

    console.log(`[AutoFixer] 技能 ${skillSlug} 修复完成, 版本: ${version.version}`);

    return {
      success: true,
      version: version.version,
      summary: analysis.summary,
      tokensUsed
    };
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

  async _getRecentFailures(skillSlug, limit = 5) {
    const executions = await this.storage.getRecentExecutions(skillSlug, 20);
    return executions.filter(e => !e.success).slice(0, limit);
  }

  async _analyzeFailures(skill, failures) {
    const errorTypes = {};
    const errorMessages = [];

    for (const failure of failures) {
      const errorType = failure.error_type || 'unknown';
      errorTypes[errorType] = (errorTypes[errorType] || 0) + 1;
      
      if (failure.error) {
        errorMessages.push(failure.error.substring(0, 200));
      }
    }

    const dominantErrorType = Object.entries(errorTypes)
      .sort((a, b) => b[1] - a[1])[0]?.[0] || 'unknown';

    const summary = `检测到 ${failures.length} 次失败，主要错误类型: ${dominantErrorType}`;

    return {
      summary,
      errorTypes,
      dominantErrorType,
      errorMessages,
      failureCount: failures.length
    };
  }

  _buildFixPrompt(skill, analysis) {
    return `你是一个技能修复专家。请分析以下技能的问题并提供修复版本。

## 技能信息
- 名称: ${skill.name}
- 描述: ${skill.description}

## 当前技能内容
\`\`\`
${skill.content}
\`\`\`

## 失败分析
- 失败次数: ${analysis.failureCount}
- 主要错误类型: ${analysis.dominantErrorType}
- 错误示例:
${analysis.errorMessages.slice(0, 3).map((e, i) => `${i + 1}. ${e}`).join('\n')}

## 任务
请分析技能内容中可能导致失败的问题，并提供修复后的技能内容。

修复要求:
1. 保持技能的核心功能不变
2. 修复可能导致失败的问题
3. 添加更好的错误处理
4. 优化提示词的清晰度

请直接输出修复后的技能内容，不要包含任何解释或注释。`;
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
        temperature: 0.3,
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

  async canFix(skillSlug) {
    const lastFix = await this._getLastFixTime(skillSlug);
    if (lastFix) {
      const cooldownMs = this.config.cooldownMinutes * 60 * 1000;
      const timeSinceLastFix = Date.now() - new Date(lastFix).getTime();
      if (timeSinceLastFix < cooldownMs) {
        return { canFix: false, reason: '冷却期内' };
      }
    }

    const recentFailures = await this._getRecentFailures(skillSlug);
    if (recentFailures.length === 0) {
      return { canFix: false, reason: '没有失败记录' };
    }

    return { canFix: true };
  }

  async _getLastFixTime(skillSlug) {
    const evolutions = await this.storage.getRecentEvolutions(skillSlug, 10);
    const lastFix = evolutions.find(e => e.evolution_type === 'FIX' && e.success);
    return lastFix?.created_at || null;
  }
}

module.exports = { AutoFixer };
