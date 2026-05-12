const { EvolutionStorage } = require('./evolution-storage');
const { AutoFixer } = require('./auto-fixer');
const { AutoImprover } = require('./auto-improver');
const { AutoLearner } = require('./auto-learner');
const { QualityMonitor } = require('./quality-monitor');
const { SkillAnalyzer } = require('./skill-analyzer');

const DEFAULT_CONFIG = {
  enabled: true,
  autoFix: {
    enabled: true,
    maxAttempts: 3,
    cooldownMinutes: 60,
    minFailures: 2
  },
  autoImprove: {
    enabled: true,
    minExecutions: 10,
    minSuccessRate: 0.8,
    cooldownMinutes: 120
  },
  autoLearn: {
    enabled: true,
    minExecutions: 20,
    patternThreshold: 0.7
  },
  qualityMonitor: {
    checkIntervalMinutes: 60,
    lowQualityThreshold: 0.5,
    highQualityThreshold: 0.9,
    minExecutionsForAlert: 5
  },
  llm: {
    provider: 'openai',
    baseUrl: process.env.OPENAI_BASE_URL || 'http://localhost:36028/v1',
    apiKey: process.env.OPENAI_API_KEY || '521321',
    model: process.env.OPENAI_MODEL_NAME || 'qwen3.6-27b'
  }
};

class SkillEvolutionEngine {
  constructor(config = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.enabled = this.config.enabled && process.env.EVOLUTION_ENABLED !== 'false';
    
    this.storage = new EvolutionStorage(this.config.dbPath);
    this.autoFixer = null;
    this.autoImprover = null;
    this.autoLearner = null;
    this.qualityMonitor = null;
    this.skillAnalyzer = null;
    
    this.llmClient = null;
    this.skillsManager = null;
    this.processingQueue = false;
    this.initialized = false;
  }

  async init() {
    if (this.initialized) return;

    await this.storage.init();
    
    this.skillAnalyzer = new SkillAnalyzer(this.storage, this.config.llm);
    
    this.autoFixer = new AutoFixer(
      this.storage, 
      this.config.llm, 
      this.config.autoFix
    );
    
    this.autoImprover = new AutoImprover(
      this.storage, 
      this.config.llm, 
      this.config.autoImprove
    );
    
    this.autoLearner = new AutoLearner(
      this.storage, 
      this.config.llm, 
      this.config.autoLearn
    );
    
    this.qualityMonitor = new QualityMonitor(
      this.storage, 
      this.config.qualityMonitor
    );

    this.initialized = true;
    console.log('[SkillEvolutionEngine] 初始化完成, enabled:', this.enabled);
  }

  setLLMClient(client) {
    this.llmClient = client;
    if (this.autoFixer) this.autoFixer.setLLMClient(client);
    if (this.autoImprover) this.autoImprover.setLLMClient(client);
    if (this.autoLearner) this.autoLearner.setLLMClient(client);
    if (this.skillAnalyzer) this.skillAnalyzer.setLLMClient(client);
  }

  setSkillsManager(manager) {
    this.skillsManager = manager;
    if (this.autoFixer) this.autoFixer.setSkillsManager(manager);
    if (this.autoImprover) this.autoImprover.setSkillsManager(manager);
    if (this.autoLearner) this.autoLearner.setSkillsManager(manager);
  }

  async analyzeExecution(skillSlug, executionResult) {
    if (!this.enabled || !this.initialized) {
      return null;
    }

    try {
      await this.storage.recordExecution({
        skillSlug,
        agentId: executionResult.agentId,
        clawId: executionResult.clawId,
        sessionId: executionResult.sessionId,
        inputSummary: executionResult.inputSummary || executionResult.input,
        outputSummary: executionResult.outputSummary || executionResult.output,
        success: executionResult.success,
        error: executionResult.error,
        errorType: executionResult.errorType,
        durationMs: executionResult.durationMs,
        tokensUsed: executionResult.tokensUsed
      });

      const today = new Date().toISOString().split('T')[0];
      await this.storage.updateMetrics(skillSlug, today, {
        success: executionResult.success,
        durationMs: executionResult.durationMs,
        tokensUsed: executionResult.tokensUsed
      });

      if (!executionResult.success) {
        if (this.config.autoFix.enabled) {
          return this._triggerAutoFix(skillSlug, executionResult);
        }
      } else {
        if (this.config.autoImprove.enabled) {
          this._scheduleImprovement(skillSlug, executionResult);
        }
        
        if (this.config.autoLearn.enabled) {
          this._analyzeForLearning(skillSlug, executionResult);
        }
      }

      return null;
    } catch (error) {
      console.error('[SkillEvolutionEngine] analyzeExecution 错误:', error);
      return null;
    }
  }

  async _triggerAutoFix(skillSlug, executionResult) {
    const recentFailures = await this._getRecentFailureCount(skillSlug);
    
    if (recentFailures < this.config.autoFix.minFailures) {
      console.log(`[SkillEvolutionEngine] ${skillSlug} 失败次数 ${recentFailures} 未达到阈值 ${this.config.autoFix.minFailures}`);
      return null;
    }

    const lastFix = await this._getLastFixTime(skillSlug);
    if (lastFix) {
      const cooldownMs = this.config.autoFix.cooldownMinutes * 60 * 1000;
      const timeSinceLastFix = Date.now() - new Date(lastFix).getTime();
      if (timeSinceLastFix < cooldownMs) {
        console.log(`[SkillEvolutionEngine] ${skillSlug} 在冷却期内，跳过修复`);
        return null;
      }
    }

    console.log(`[SkillEvolutionEngine] 触发自动修复: ${skillSlug}`);
    return this.autoFixer.fix(skillSlug, executionResult);
  }

  async _getRecentFailureCount(skillSlug) {
    const executions = await this.storage.getRecentExecutions(skillSlug, 10);
    return executions.filter(e => !e.success).length;
  }

  async _getLastFixTime(skillSlug) {
    const evolutions = await this.storage.getRecentEvolutions(skillSlug, 10);
    const lastFix = evolutions.find(e => e.evolution_type === 'FIX');
    return lastFix?.created_at || null;
  }

  _scheduleImprovement(skillSlug, executionResult) {
    this.storage.addToEvolutionQueue({
      skillSlug,
      type: 'IMPROVE',
      triggerReason: `成功执行，分析改进机会`,
      priority: 1
    });
  }

  async _analyzeForLearning(skillSlug, executionResult) {
    if (this.skillAnalyzer) {
      await this.skillAnalyzer.analyzePattern(skillSlug, executionResult);
    }
  }

  async runPeriodicEvolution() {
    if (!this.enabled || !this.initialized) {
      return { processed: 0 };
    }

    console.log('[SkillEvolutionEngine] 开始定期进化检查...');
    
    let processed = 0;

    const lowQualitySkills = await this.storage.getLowQualitySkills(
      this.config.qualityMonitor.lowQualityThreshold,
      this.config.qualityMonitor.minExecutionsForAlert
    );

    for (const skill of lowQualitySkills) {
      console.log(`[SkillEvolutionEngine] 低质量技能: ${skill.skill_slug}, 成功率: ${skill.avg_success_rate}`);
      
      await this.storage.addToEvolutionQueue({
        skillSlug: skill.skill_slug,
        type: 'FIX',
        triggerReason: `低成功率: ${(skill.avg_success_rate * 100).toFixed(1)}%`,
        priority: 10
      });
      processed++;
    }

    const improvementCandidates = await this.storage.getImprovementCandidates(
      this.config.autoImprove.minExecutions,
      this.config.autoImprove.minSuccessRate
    );

    for (const skill of improvementCandidates) {
      console.log(`[SkillEvolutionEngine] 改进候选: ${skill.skill_slug}, 成功率: ${skill.avg_success_rate}`);
      
      await this.storage.addToEvolutionQueue({
        skillSlug: skill.skill_slug,
        type: 'IMPROVE',
        triggerReason: `高成功率，分析改进机会`,
        priority: 5
      });
      processed++;
    }

    await this.processQueue();

    return { processed };
  }

  async processQueue() {
    if (this.processingQueue) {
      return { status: 'already_processing' };
    }

    this.processingQueue = true;
    let processed = 0;

    try {
      while (true) {
        const item = await this.storage.getNextFromQueue();
        if (!item) break;

        console.log(`[SkillEvolutionEngine] 处理队列项: ${item.skill_slug} - ${item.evolution_type}`);

        await this.storage.updateQueueItem(item.id, {
          status: 'processing',
          startedAt: new Date().toISOString()
        });

        try {
          let result;
          
          switch (item.evolution_type) {
            case 'FIX':
              result = await this.autoFixer.fix(item.skill_slug);
              break;
            case 'IMPROVE':
              result = await this.autoImprover.improve(item.skill_slug);
              break;
            case 'LEARN':
              result = await this.autoLearner.learn(item.skill_slug);
              break;
            default:
              throw new Error(`未知进化类型: ${item.evolution_type}`);
          }

          await this.storage.updateQueueItem(item.id, {
            status: 'completed',
            result: JSON.stringify(result),
            completedAt: new Date().toISOString()
          });

          processed++;
        } catch (error) {
          const attempts = item.attempts + 1;
          
          if (attempts >= item.max_attempts) {
            await this.storage.updateQueueItem(item.id, {
              status: 'failed',
              attempts,
              error: error.message,
              completedAt: new Date().toISOString()
            });
          } else {
            await this.storage.updateQueueItem(item.id, {
              status: 'pending',
              attempts,
              error: error.message
            });
          }
        }
      }
    } finally {
      this.processingQueue = false;
    }

    return { processed };
  }

  async triggerEvolution(skillSlug, type, reason) {
    if (!this.enabled) {
      return { success: false, error: '进化引擎未启用' };
    }

    await this.storage.addToEvolutionQueue({
      skillSlug,
      type: type.toUpperCase(),
      triggerReason: reason,
      priority: 20
    });

    return this.processQueue();
  }

  async getStats(skillSlug) {
    const metrics = await this.storage.getAggregatedMetrics(skillSlug);
    const evolutionStats = await this.storage.getEvolutionStats(skillSlug);
    const recentExecutions = await this.storage.getRecentExecutions(skillSlug, 10);
    const recentEvolutions = await this.storage.getRecentEvolutions(skillSlug, 10);
    const versionHistory = await this.storage.getVersionHistory(skillSlug, 10);

    return {
      metrics,
      evolutionStats,
      recentExecutions,
      recentEvolutions,
      versionHistory
    };
  }

  async getHealthReport() {
    const lowQualitySkills = await this.storage.getLowQualitySkills(0.5, 5);
    const improvementCandidates = await this.storage.getImprovementCandidates(20, 0.8);
    
    return {
      lowQualitySkills,
      improvementCandidates,
      timestamp: new Date().toISOString()
    };
  }

  async rollback(skillSlug, targetVersion) {
    if (!this.skillsManager) {
      return { success: false, error: 'SkillsManager 未设置' };
    }

    const version = await this.storage.getVersion(skillSlug, targetVersion);
    if (!version) {
      return { success: false, error: `版本 ${targetVersion} 不存在` };
    }

    const skill = this.skillsManager.getInstalledSkill(skillSlug);
    if (!skill) {
      return { success: false, error: `技能 ${skillSlug} 不存在` };
    }

    const skillPath = skill.path;
    const fs = require('fs');
    const path = require('path');
    
    const skillMdPath = path.join(skillPath, 'SKILL.md');
    fs.writeFileSync(skillMdPath, version.content);

    await this.storage.createVersion({
      skillSlug,
      content: version.content,
      changeSummary: `回滚到版本 ${targetVersion}`,
      changeType: 'MANUAL'
    });

    return { success: true, version: targetVersion };
  }

  isEnabled() {
    return this.enabled;
  }

  setEnabled(enabled) {
    this.enabled = enabled && process.env.EVOLUTION_ENABLED !== 'false';
    console.log('[SkillEvolutionEngine] 设置启用状态:', this.enabled);
  }
}

module.exports = { SkillEvolutionEngine };
