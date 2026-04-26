const fs = require('fs');
const path = require('path');

let Database = null;
try {
  Database = require('better-sqlite3');
} catch (e) {
  console.warn('[EvolutionStorage] better-sqlite3 not available, using fallback');
}

const DEFAULT_DB_PATH = process.env.EVOLUTION_DB_PATH || '/mnt/mep/mgchat/storage-lite/evolution/evolution.db';

class EvolutionStorage {
  constructor(dbPath = DEFAULT_DB_PATH) {
    this.dbPath = dbPath;
    this.db = null;
    this.initialized = false;
  }

  async init() {
    if (this.initialized) return;

    const dbDir = path.dirname(this.dbPath);
    if (!fs.existsSync(dbDir)) {
      fs.mkdirSync(dbDir, { recursive: true });
    }

    if (Database) {
      this.db = new Database(this.dbPath);
      this.db.pragma('journal_mode = WAL');
      
      const schemaPath = path.join(dbDir, 'schemas.sql');
      if (fs.existsSync(schemaPath)) {
        const schema = fs.readFileSync(schemaPath, 'utf8');
        this.db.exec(schema);
      }
    } else {
      this.db = new FallbackStorage(this.dbPath);
    }

    this.initialized = true;
    console.log('[EvolutionStorage] 初始化完成:', this.dbPath);
  }

  recordExecution(data) {
    const stmt = this.db.prepare(`
      INSERT INTO skill_executions 
      (skill_slug, agent_id, claw_id, session_id, input_summary, output_summary, 
       success, error, error_type, duration_ms, tokens_used, user_feedback)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    
    return stmt.run(
      data.skillSlug,
      data.agentId || null,
      data.clawId || null,
      data.sessionId || null,
      this._truncate(data.inputSummary, 500),
      this._truncate(data.outputSummary, 500),
      data.success ? 1 : 0,
      this._truncate(data.error, 1000),
      data.errorType || null,
      data.durationMs || 0,
      data.tokensUsed || 0,
      data.userFeedback || null
    );
  }

  recordEvolution(data) {
    const stmt = this.db.prepare(`
      INSERT INTO skill_evolutions 
      (skill_slug, evolution_type, trigger_reason, before_content, after_content, 
       success, error_message, llm_model, tokens_used)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    
    const result = stmt.run(
      data.skillSlug,
      data.type,
      this._truncate(data.triggerReason, 500),
      data.beforeContent,
      data.afterContent,
      data.success ? 1 : 0,
      this._truncate(data.errorMessage, 1000),
      data.llmModel || null,
      data.tokensUsed || 0
    );

    this._updateMetricsEvolutionCount(data.skillSlug);
    
    return result;
  }

  createVersion(data) {
    const currentVersion = this.getLatestVersion(data.skillSlug);
    const newVersion = currentVersion + 1;

    const stmt = this.db.prepare(`
      INSERT INTO skill_versions 
      (skill_slug, version, content, change_summary, change_type, parent_version, is_active)
      VALUES (?, ?, ?, ?, ?, ?, 1)
    `);
    
    this.db.prepare(`UPDATE skill_versions SET is_active = 0 WHERE skill_slug = ?`).run(data.skillSlug);
    
    stmt.run(
      data.skillSlug,
      newVersion,
      data.content,
      data.changeSummary || null,
      data.changeType || 'MANUAL',
      currentVersion > 0 ? currentVersion : null
    );

    return { version: newVersion };
  }

  getLatestVersion(skillSlug) {
    const stmt = this.db.prepare(`
      SELECT MAX(version) as version FROM skill_versions WHERE skill_slug = ?
    `);
    const result = stmt.get(skillSlug);
    return result?.version || 0;
  }

  getVersion(skillSlug, version) {
    const stmt = this.db.prepare(`
      SELECT * FROM skill_versions WHERE skill_slug = ? AND version = ?
    `);
    return stmt.get(skillSlug, version);
  }

  getActiveVersion(skillSlug) {
    const stmt = this.db.prepare(`
      SELECT * FROM skill_versions WHERE skill_slug = ? AND is_active = 1
    `);
    return stmt.get(skillSlug);
  }

  getVersionHistory(skillSlug, limit = 20) {
    const stmt = this.db.prepare(`
      SELECT * FROM skill_versions 
      WHERE skill_slug = ? 
      ORDER BY version DESC 
      LIMIT ?
    `);
    return stmt.all(skillSlug, limit);
  }

  updateMetrics(skillSlug, date, data) {
    const stmt = this.db.prepare(`
      INSERT INTO skill_metrics 
      (skill_slug, date, total_executions, successful_executions, failed_executions,
       avg_duration_ms, total_tokens, success_rate, positive_feedback_count, negative_feedback_count)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(skill_slug, date) DO UPDATE SET
        total_executions = total_executions + excluded.total_executions,
        successful_executions = successful_executions + excluded.successful_executions,
        failed_executions = failed_executions + excluded.failed_executions,
        total_tokens = total_tokens + excluded.total_tokens,
        positive_feedback_count = positive_feedback_count + excluded.positive_feedback_count,
        negative_feedback_count = negative_feedback_count + excluded.negative_feedback_count,
        success_rate = CAST(successful_executions AS REAL) / total_executions,
        updated_at = CURRENT_TIMESTAMP
    `);

    return stmt.run(
      skillSlug,
      date,
      data.totalExecutions || 1,
      data.successfulExecutions || (data.success ? 1 : 0),
      data.failedExecutions || (data.success ? 0 : 1),
      data.avgDurationMs || data.durationMs || 0,
      data.totalTokens || data.tokensUsed || 0,
      data.successRate || (data.success ? 1.0 : 0.0),
      data.positiveFeedback || 0,
      data.negativeFeedback || 0
    );
  }

  getMetrics(skillSlug, days = 30) {
    const stmt = this.db.prepare(`
      SELECT * FROM skill_metrics 
      WHERE skill_slug = ? 
      ORDER BY date DESC 
      LIMIT ?
    `);
    return stmt.all(skillSlug, days);
  }

  getAggregatedMetrics(skillSlug) {
    const stmt = this.db.prepare(`
      SELECT 
        SUM(total_executions) as total_executions,
        SUM(successful_executions) as successful_executions,
        SUM(failed_executions) as failed_executions,
        AVG(avg_duration_ms) as avg_duration_ms,
        SUM(total_tokens) as total_tokens,
        AVG(success_rate) as avg_success_rate,
        SUM(positive_feedback_count) as positive_feedback_count,
        SUM(negative_feedback_count) as negative_feedback_count
      FROM skill_metrics 
      WHERE skill_slug = ?
    `);
    return stmt.get(skillSlug);
  }

  getLowQualitySkills(threshold = 0.5, minExecutions = 10) {
    const stmt = this.db.prepare(`
      SELECT 
        skill_slug,
        SUM(total_executions) as total_executions,
        AVG(success_rate) as avg_success_rate
      FROM skill_metrics 
      GROUP BY skill_slug
      HAVING total_executions >= ? AND avg_success_rate < ?
      ORDER BY avg_success_rate ASC
    `);
    return stmt.all(minExecutions, threshold);
  }

  getImprovementCandidates(minExecutions = 20, minSuccessRate = 0.8) {
    const stmt = this.db.prepare(`
      SELECT 
        skill_slug,
        SUM(total_executions) as total_executions,
        AVG(success_rate) as avg_success_rate,
        SUM(positive_feedback_count) as positive_feedback
      FROM skill_metrics 
      GROUP BY skill_slug
      HAVING total_executions >= ? AND avg_success_rate >= ?
      ORDER BY positive_feedback DESC
    `);
    return stmt.all(minExecutions, minSuccessRate);
  }

  getRecentExecutions(skillSlug, limit = 100) {
    const stmt = this.db.prepare(`
      SELECT * FROM skill_executions 
      WHERE skill_slug = ? 
      ORDER BY created_at DESC 
      LIMIT ?
    `);
    return stmt.all(skillSlug, limit);
  }

  getRecentEvolutions(skillSlug, limit = 50) {
    const stmt = this.db.prepare(`
      SELECT * FROM skill_evolutions 
      WHERE skill_slug = ? 
      ORDER BY created_at DESC 
      LIMIT ?
    `);
    return stmt.all(skillSlug, limit);
  }

  getEvolutionStats(skillSlug) {
    const stmt = this.db.prepare(`
      SELECT 
        evolution_type,
        COUNT(*) as count,
        SUM(CASE WHEN success = 1 THEN 1 ELSE 0 END) as successful,
        AVG(tokens_used) as avg_tokens
      FROM skill_evolutions 
      WHERE skill_slug = ?
      GROUP BY evolution_type
    `);
    return stmt.all(skillSlug);
  }

  addToEvolutionQueue(data) {
    const stmt = this.db.prepare(`
      INSERT INTO evolution_queue 
      (skill_slug, evolution_type, trigger_reason, priority)
      VALUES (?, ?, ?, ?)
    `);
    return stmt.run(
      data.skillSlug,
      data.type,
      data.triggerReason || null,
      data.priority || 0
    );
  }

  getNextFromQueue() {
    const stmt = this.db.prepare(`
      SELECT * FROM evolution_queue 
      WHERE status = 'pending' 
      ORDER BY priority DESC, created_at ASC 
      LIMIT 1
    `);
    return stmt.get();
  }

  updateQueueItem(id, data) {
    const sets = [];
    const values = [];
    
    if (data.status !== undefined) {
      sets.push('status = ?');
      values.push(data.status);
    }
    if (data.attempts !== undefined) {
      sets.push('attempts = ?');
      values.push(data.attempts);
    }
    if (data.result !== undefined) {
      sets.push('result = ?');
      values.push(data.result);
    }
    if (data.error !== undefined) {
      sets.push('error = ?');
      values.push(data.error);
    }
    if (data.startedAt !== undefined) {
      sets.push('started_at = ?');
      values.push(data.startedAt);
    }
    if (data.completedAt !== undefined) {
      sets.push('completed_at = ?');
      values.push(data.completedAt);
    }

    if (sets.length === 0) return;

    values.push(id);
    const stmt = this.db.prepare(`UPDATE evolution_queue SET ${sets.join(', ')} WHERE id = ?`);
    return stmt.run(...values);
  }

  recordCloudSync(data) {
    const stmt = this.db.prepare(`
      INSERT INTO cloud_sync_log 
      (action, skill_slug, cloud_skill_id, cloud_skill_name, success, error, sync_data)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    return stmt.run(
      data.action,
      data.skillSlug || null,
      data.cloudSkillId || null,
      data.cloudSkillName || null,
      data.success ? 1 : 0,
      data.error || null,
      data.syncData ? JSON.stringify(data.syncData) : null
    );
  }

  getCloudSyncHistory(skillSlug, limit = 20) {
    const stmt = this.db.prepare(`
      SELECT * FROM cloud_sync_log 
      WHERE skill_slug = ? 
      ORDER BY created_at DESC 
      LIMIT ?
    `);
    return stmt.all(skillSlug, limit);
  }

  savePattern(data) {
    const stmt = this.db.prepare(`
      INSERT INTO skill_patterns 
      (skill_slug, pattern_type, pattern_data, occurrence_count, success_rate)
      VALUES (?, ?, ?, 1, ?)
      ON CONFLICT DO UPDATE SET
        occurrence_count = occurrence_count + 1,
        last_seen_at = CURRENT_TIMESTAMP
    `);
    return stmt.run(
      data.skillSlug,
      data.patternType,
      JSON.stringify(data.patternData),
      data.successRate || 0
    );
  }

  getPatterns(skillSlug, patternType = null) {
    let stmt;
    if (patternType) {
      stmt = this.db.prepare(`
        SELECT * FROM skill_patterns 
        WHERE skill_slug = ? AND pattern_type = ?
        ORDER BY occurrence_count DESC
      `);
      return stmt.all(skillSlug, patternType);
    } else {
      stmt = this.db.prepare(`
        SELECT * FROM skill_patterns 
        WHERE skill_slug = ?
        ORDER BY occurrence_count DESC
      `);
      return stmt.all(skillSlug);
    }
  }

  _updateMetricsEvolutionCount(skillSlug) {
    const today = new Date().toISOString().split('T')[0];
    const stmt = this.db.prepare(`
      INSERT INTO skill_metrics (skill_slug, date, evolution_count)
      VALUES (?, ?, 1)
      ON CONFLICT(skill_slug, date) DO UPDATE SET
        evolution_count = evolution_count + 1,
        updated_at = CURRENT_TIMESTAMP
    `);
    return stmt.run(skillSlug, today);
  }

  _truncate(str, maxLength) {
    if (!str) return null;
    if (str.length <= maxLength) return str;
    return str.substring(0, maxLength) + '...';
  }

  close() {
    if (this.db && Database) {
      this.db.close();
    }
    this.initialized = false;
  }
}

class FallbackStorage {
  constructor(dbPath) {
    this.dbPath = dbPath;
    this.data = {
      skill_evolutions: [],
      skill_executions: [],
      skill_versions: [],
      skill_metrics: [],
      cloud_sync_log: [],
      evolution_queue: [],
      skill_patterns: []
    };
    this._load();
  }

  _load() {
    const filePath = this.dbPath.replace('.db', '.json');
    if (fs.existsSync(filePath)) {
      try {
        this.data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      } catch (e) {
        console.warn('[FallbackStorage] 加载数据失败:', e.message);
      }
    }
  }

  _save() {
    const filePath = this.dbPath.replace('.db', '.json');
    fs.writeFileSync(filePath, JSON.stringify(this.data, null, 2));
  }

  prepare(sql) {
    const self = this;
    return {
      run(...args) {
        const tableMatch = sql.match(/INSERT INTO (\w+)/);
        if (tableMatch) {
          const table = tableMatch[1];
          if (self.data[table]) {
            const record = { id: self.data[table].length + 1 };
            const columns = sql.match(/\(([^)]+)\)/)[1].split(',').map(s => s.trim());
            columns.forEach((col, i) => {
              record[col] = args[i];
            });
            self.data[table].push(record);
            self._save();
          }
        }
        return { changes: 1 };
      },
      get(...args) {
        const tableMatch = sql.match(/FROM (\w+)/);
        if (tableMatch) {
          const table = tableMatch[1];
          if (self.data[table]) {
            return self.data[table].find(item => {
              const whereMatch = sql.match(/WHERE (\w+) = \?/);
              if (whereMatch) {
                return item[whereMatch[1]] === args[0];
              }
              return true;
            });
          }
        }
        return null;
      },
      all(...args) {
        const tableMatch = sql.match(/FROM (\w+)/);
        if (tableMatch) {
          const table = tableMatch[1];
          if (self.data[table]) {
            return self.data[table];
          }
        }
        return [];
      }
    };
  }

  exec(sql) {
    return this;
  }

  pragma(str) {
    return this;
  }

  close() {
    this._save();
  }
}

module.exports = { EvolutionStorage };
