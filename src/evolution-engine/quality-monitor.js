class QualityMonitor {
  constructor(storage, config = {}) {
    this.storage = storage;
    this.config = {
      checkIntervalMinutes: 60,
      lowQualityThreshold: 0.5,
      highQualityThreshold: 0.9,
      minExecutionsForAlert: 5,
      ...config
    };
    this.alertCallbacks = [];
  }

  addAlertCallback(callback) {
    this.alertCallbacks.push(callback);
  }

  async updateMetrics(skillSlug, executionResult) {
    const today = new Date().toISOString().split('T')[0];
    
    return this.storage.updateMetrics(skillSlug, today, {
      success: executionResult.success,
      durationMs: executionResult.durationMs,
      tokensUsed: executionResult.tokensUsed
    });
  }

  async getSkillHealth(skillSlug) {
    const metrics = await this.storage.getAggregatedMetrics(skillSlug);
    
    if (!metrics || !metrics.total_executions) {
      return {
        status: 'unknown',
        message: '没有执行记录'
      };
    }

    const successRate = metrics.avg_success_rate;
    const avgDuration = metrics.avg_duration_ms;
    const totalExecutions = metrics.total_executions;

    let status;
    let message;

    if (successRate >= this.config.highQualityThreshold) {
      status = 'healthy';
      message = `健康状态良好，成功率 ${(successRate * 100).toFixed(1)}%`;
    } else if (successRate >= this.config.lowQualityThreshold) {
      status = 'warning';
      message = `需要关注，成功率 ${(successRate * 100).toFixed(1)}%`;
    } else {
      status = 'critical';
      message = `需要修复，成功率 ${(successRate * 100).toFixed(1)}%`;
    }

    return {
      status,
      message,
      successRate,
      avgDuration,
      totalExecutions,
      positiveFeedback: metrics.positive_feedback_count,
      negativeFeedback: metrics.negative_feedback_count
    };
  }

  async getLowQualitySkills(threshold = null, minExecutions = null) {
    const t = threshold ?? this.config.lowQualityThreshold;
    const m = minExecutions ?? this.config.minExecutionsForAlert;
    
    return this.storage.getLowQualitySkills(t, m);
  }

  async getImprovementCandidates(minExecutions = null, minSuccessRate = null) {
    const m = minExecutions ?? 20;
    const s = minSuccessRate ?? this.config.highQualityThreshold;
    
    return this.storage.getImprovementCandidates(m, s);
  }

  async checkAllSkills() {
    const lowQualitySkills = await this.getLowQualitySkills();
    const improvementCandidates = await this.getImprovementCandidates();

    const alerts = [];

    for (const skill of lowQualitySkills) {
      const alert = {
        type: 'low_quality',
        skillSlug: skill.skill_slug,
        successRate: skill.avg_success_rate,
        totalExecutions: skill.total_executions,
        severity: skill.avg_success_rate < 0.3 ? 'high' : 'medium',
        message: `技能 ${skill.skill_slug} 成功率过低: ${(skill.avg_success_rate * 100).toFixed(1)}%`
      };
      
      alerts.push(alert);
      await this._triggerAlert(alert);
    }

    for (const skill of improvementCandidates) {
      const alert = {
        type: 'improvement_candidate',
        skillSlug: skill.skill_slug,
        successRate: skill.avg_success_rate,
        totalExecutions: skill.total_executions,
        positiveFeedback: skill.positive_feedback,
        severity: 'info',
        message: `技能 ${skill.skill_slug} 是改进候选，成功率: ${(skill.avg_success_rate * 100).toFixed(1)}%`
      };
      
      alerts.push(alert);
    }

    return {
      checkedAt: new Date().toISOString(),
      lowQualityCount: lowQualitySkills.length,
      improvementCandidateCount: improvementCandidates.length,
      alerts
    };
  }

  async _triggerAlert(alert) {
    for (const callback of this.alertCallbacks) {
      try {
        await callback(alert);
      } catch (error) {
        console.error('[QualityMonitor] 警报回调错误:', error);
      }
    }
  }

  async getTrend(skillSlug, days = 7) {
    const metrics = await this.storage.getMetrics(skillSlug, days);
    
    if (metrics.length === 0) {
      return null;
    }

    const sortedMetrics = metrics.sort((a, b) => 
      new Date(a.date).getTime() - new Date(b.date).getTime()
    );

    const trend = {
      skillSlug,
      days: sortedMetrics.length,
      executions: sortedMetrics.map(m => ({
        date: m.date,
        total: m.total_executions,
        success: m.successful_executions,
        failed: m.failed_executions,
        successRate: m.success_rate
      })),
      summary: {
        totalExecutions: sortedMetrics.reduce((sum, m) => sum + m.total_executions, 0),
        avgSuccessRate: sortedMetrics.reduce((sum, m) => sum + m.success_rate, 0) / sortedMetrics.length,
        trendDirection: this._calculateTrendDirection(sortedMetrics)
      }
    };

    return trend;
  }

  _calculateTrendDirection(metrics) {
    if (metrics.length < 2) {
      return 'stable';
    }

    const recent = metrics.slice(-3);
    const older = metrics.slice(0, -3);

    if (older.length === 0) {
      return 'stable';
    }

    const recentAvg = recent.reduce((sum, m) => sum + m.success_rate, 0) / recent.length;
    const olderAvg = older.reduce((sum, m) => sum + m.success_rate, 0) / older.length;

    const diff = recentAvg - olderAvg;

    if (diff > 0.05) {
      return 'improving';
    } else if (diff < -0.05) {
      return 'declining';
    } else {
      return 'stable';
    }
  }

  async getDashboard() {
    const lowQuality = await this.getLowQualitySkills();
    const improvementCandidates = await this.getImprovementCandidates();

    const allMetrics = await this._getAllMetrics();

    const summary = {
      totalSkills: allMetrics.length,
      healthySkills: allMetrics.filter(m => m.avg_success_rate >= this.config.highQualityThreshold).length,
      warningSkills: allMetrics.filter(m => 
        m.avg_success_rate >= this.config.lowQualityThreshold && 
        m.avg_success_rate < this.config.highQualityThreshold
      ).length,
      criticalSkills: allMetrics.filter(m => m.avg_success_rate < this.config.lowQualityThreshold).length,
      totalExecutions: allMetrics.reduce((sum, m) => sum + (m.total_executions || 0), 0),
      avgSuccessRate: allMetrics.length > 0 
        ? allMetrics.reduce((sum, m) => sum + (m.avg_success_rate || 0), 0) / allMetrics.length 
        : 0
    };

    return {
      summary,
      lowQualitySkills: lowQuality.slice(0, 10),
      improvementCandidates: improvementCandidates.slice(0, 10),
      timestamp: new Date().toISOString()
    };
  }

  async _getAllMetrics() {
    const stmt = this.storage.db.prepare(`
      SELECT 
        skill_slug,
        SUM(total_executions) as total_executions,
        AVG(success_rate) as avg_success_rate
      FROM skill_metrics
      GROUP BY skill_slug
    `);
    
    return stmt.all();
  }

  async recordFeedback(skillSlug, feedback) {
    const today = new Date().toISOString().split('T')[0];
    
    const positiveFeedback = feedback === 'positive' ? 1 : 0;
    const negativeFeedback = feedback === 'negative' ? 1 : 0;

    return this.storage.updateMetrics(skillSlug, today, {
      positiveFeedback,
      negativeFeedback
    });
  }
}

module.exports = { QualityMonitor };
