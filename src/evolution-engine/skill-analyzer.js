class SkillAnalyzer {
  constructor(storage, llmConfig) {
    this.storage = storage;
    this.llmConfig = llmConfig;
    this.llmClient = null;
  }

  setLLMClient(client) {
    this.llmClient = client;
  }

  async analyzePattern(skillSlug, executionResult) {
    const patterns = [];

    if (executionResult.inputSummary) {
      const inputPattern = await this._extractInputPattern(executionResult.inputSummary);
      if (inputPattern) {
        patterns.push({
          type: 'input',
          data: inputPattern
        });
      }
    }

    if (executionResult.outputSummary) {
      const outputPattern = await this._extractOutputPattern(executionResult.outputSummary);
      if (outputPattern) {
        patterns.push({
          type: 'output',
          data: outputPattern
        });
      }
    }

    if (executionResult.success && executionResult.durationMs) {
      if (executionResult.durationMs < 3000) {
        patterns.push({
          type: 'efficiency',
          data: { fastExecution: true, duration: executionResult.durationMs }
        });
      } else if (executionResult.durationMs > 30000) {
        patterns.push({
          type: 'efficiency',
          data: { slowExecution: true, duration: executionResult.durationMs }
        });
      }
    }

    if (executionResult.error) {
      patterns.push({
        type: 'error',
        data: { 
          errorType: executionResult.errorType || 'unknown',
          errorMessage: executionResult.error.substring(0, 200)
        }
      });
    }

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

  async _extractInputPattern(input) {
    const keywords = this._extractKeywords(input);
    
    if (keywords.length === 0) {
      return null;
    }

    return {
      keywords: keywords.slice(0, 5),
      length: input.length,
      hasQuestion: input.includes('?') || input.includes('？'),
      hasCode: input.includes('```') || input.includes('function') || input.includes('class')
    };
  }

  async _extractOutputPattern(output) {
    const keywords = this._extractKeywords(output);
    
    if (keywords.length === 0) {
      return null;
    }

    return {
      keywords: keywords.slice(0, 5),
      length: output.length,
      hasCode: output.includes('```') || output.includes('function') || output.includes('class'),
      hasList: output.includes('- ') || output.includes('* ') || /^\d+\./m.test(output)
    };
  }

  _extractKeywords(text) {
    const stopWords = new Set([
      'the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
      'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'could',
      'should', 'may', 'might', 'must', 'shall', 'can', 'need', 'dare',
      'ought', 'used', 'to', 'of', 'in', 'for', 'on', 'with', 'at', 'by',
      'from', 'as', 'into', 'through', 'during', 'before', 'after',
      'above', 'below', 'between', 'under', 'again', 'further', 'then',
      'once', 'here', 'there', 'when', 'where', 'why', 'how', 'all', 'each',
      'few', 'more', 'most', 'other', 'some', 'such', 'no', 'nor', 'not',
      'only', 'own', 'same', 'so', 'than', 'too', 'very', 'just', 'and',
      'but', 'if', 'or', 'because', 'until', 'while', 'this', 'that',
      'these', 'those', 'i', 'me', 'my', 'myself', 'we', 'our', 'ours',
      'you', 'your', 'yours', 'he', 'him', 'his', 'she', 'her', 'hers',
      'it', 'its', 'they', 'them', 'their', 'what', 'which', 'who', 'whom'
    ]);

    const words = text.toLowerCase()
      .replace(/[^\w\s\u4e00-\u9fff]/g, ' ')
      .split(/\s+/)
      .filter(word => word.length > 2 && !stopWords.has(word));

    const frequency = {};
    for (const word of words) {
      frequency[word] = (frequency[word] || 0) + 1;
    }

    return Object.entries(frequency)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([word, count]) => ({ word, count }));
  }

  async analyzeSkillContent(skillSlug, content) {
    const analysis = {
      structure: this._analyzeStructure(content),
      keywords: this._extractKeywords(content),
      sections: this._extractSections(content),
      quality: this._assessQuality(content)
    };

    return analysis;
  }

  _analyzeStructure(content) {
    const lines = content.split('\n');
    
    return {
      totalLines: lines.length,
      headingCount: (content.match(/^#+\s/gm) || []).length,
      codeBlockCount: (content.match(/```/g) || []).length / 2,
      listCount: (content.match(/^[-*]\s/gm) || []).length,
      avgLineLength: lines.reduce((sum, line) => sum + line.length, 0) / lines.length
    };
  }

  _extractSections(content) {
    const sections = [];
    const lines = content.split('\n');
    
    let currentSection = null;
    
    for (const line of lines) {
      const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
      
      if (headingMatch) {
        if (currentSection) {
          sections.push(currentSection);
        }
        
        currentSection = {
          level: headingMatch[1].length,
          title: headingMatch[2],
          content: ''
        };
      } else if (currentSection) {
        currentSection.content += line + '\n';
      }
    }
    
    if (currentSection) {
      sections.push(currentSection);
    }

    return sections;
  }

  _assessQuality(content) {
    const score = {
      total: 0,
      breakdown: {}
    };

    if (content.length > 100) {
      score.breakdown.length = 10;
      score.total += 10;
    }

    if (content.includes('##') || content.includes('###')) {
      score.breakdown.structure = 15;
      score.total += 15;
    }

    if (content.includes('```')) {
      score.breakdown.examples = 20;
      score.total += 20;
    }

    if (content.includes('- ') || content.includes('* ')) {
      score.breakdown.lists = 10;
      score.total += 10;
    }

    if (content.length > 500) {
      score.breakdown.detail = 15;
      score.total += 15;
    }

    if (/步骤|step|流程|workflow/i.test(content)) {
      score.breakdown.process = 15;
      score.total += 15;
    }

    if (/注意|warning|重要|important/i.test(content)) {
      score.breakdown.warnings = 10;
      score.total += 10;
    }

    score.breakdown.total = score.total;
    score.grade = score.total >= 70 ? 'A' : score.total >= 50 ? 'B' : score.total >= 30 ? 'C' : 'D';

    return score;
  }

  async compareVersions(skillSlug, version1, version2) {
    const v1 = await this.storage.getVersion(skillSlug, version1);
    const v2 = await this.storage.getVersion(skillSlug, version2);

    if (!v1 || !v2) {
      return null;
    }

    const analysis1 = await this.analyzeSkillContent(skillSlug, v1.content);
    const analysis2 = await this.analyzeSkillContent(skillSlug, v2.content);

    return {
      version1: {
        number: version1,
        analysis: analysis1
      },
      version2: {
        number: version2,
        analysis: analysis2
      },
      diff: {
        lengthDiff: v2.content.length - v1.content.length,
        qualityDiff: analysis2.quality.total - analysis1.quality.total,
        structureDiff: analysis2.structure.headingCount - analysis1.structure.headingCount
      }
    };
  }

  async suggestImprovements(skillSlug) {
    const activeVersion = await this.storage.getActiveVersion(skillSlug);
    
    if (!activeVersion) {
      return null;
    }

    const analysis = await this.analyzeSkillContent(skillSlug, activeVersion.content);
    const suggestions = [];

    if (analysis.quality.total < 50) {
      suggestions.push({
        type: 'quality',
        priority: 'high',
        message: '技能质量较低，建议添加更多结构和示例'
      });
    }

    if (analysis.structure.codeBlockCount === 0) {
      suggestions.push({
        type: 'examples',
        priority: 'medium',
        message: '建议添加代码示例或使用示例'
      });
    }

    if (analysis.structure.headingCount < 3) {
      suggestions.push({
        type: 'structure',
        priority: 'medium',
        message: '建议添加更多章节标题来组织内容'
      });
    }

    if (activeVersion.content.length < 300) {
      suggestions.push({
        type: 'detail',
        priority: 'low',
        message: '建议添加更详细的说明'
      });
    }

    return {
      skillSlug,
      currentQuality: analysis.quality,
      suggestions
    };
  }
}

module.exports = { SkillAnalyzer };
