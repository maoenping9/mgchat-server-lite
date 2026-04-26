const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

class SQLiteStore {
  constructor(dbPath) {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this._initTables();
    console.log(`[SQLiteStore] Database initialized at ${dbPath}`);
  }

  _initTables() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS agent_states (
        key TEXT PRIMARY KEY,
        state_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS subagent_states (
        key TEXT PRIMARY KEY,
        state_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS groups (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        members_json TEXT NOT NULL,
        settings_json TEXT NOT NULL,
        topics_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS event_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_type TEXT NOT NULL,
        event_json TEXT NOT NULL,
        agent_id TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS cron_jobs (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        schedule_json TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        agent_id TEXT,
        claw_id TEXT,
        enabled INTEGER NOT NULL DEFAULT 1,
        last_run TEXT,
        next_run TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_event_log_agent ON event_log(agent_id);
      CREATE INDEX IF NOT EXISTS idx_event_log_type ON event_log(event_type);
      CREATE INDEX IF NOT EXISTS idx_cron_jobs_next_run ON cron_jobs(next_run);
    `);
  }

  close() {
    if (this.db) {
      this.db.close();
    }
  }

  saveAgentState(key, state) {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO agent_states (key, state_json, updated_at)
      VALUES (?, ?, ?)
    `);
    stmt.run(key, JSON.stringify(state), new Date().toISOString());
  }

  loadAgentState(key) {
    const stmt = this.db.prepare('SELECT state_json FROM agent_states WHERE key = ?');
    const row = stmt.get(key);
    return row ? JSON.parse(row.state_json) : null;
  }

  loadAllAgentStates() {
    const stmt = this.db.prepare('SELECT key, state_json FROM agent_states');
    const rows = stmt.all();
    const result = {};
    for (const row of rows) {
      result[row.key] = JSON.parse(row.state_json);
    }
    return result;
  }

  deleteAgentState(key) {
    const stmt = this.db.prepare('DELETE FROM agent_states WHERE key = ?');
    stmt.run(key);
  }

  saveSubagentState(key, state) {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO subagent_states (key, state_json, updated_at)
      VALUES (?, ?, ?)
    `);
    stmt.run(key, JSON.stringify(state), new Date().toISOString());
  }

  loadSubagentState(key) {
    const stmt = this.db.prepare('SELECT state_json FROM subagent_states WHERE key = ?');
    const row = stmt.get(key);
    return row ? JSON.parse(row.state_json) : null;
  }

  loadAllSubagentStates() {
    const stmt = this.db.prepare('SELECT key, state_json FROM subagent_states');
    const rows = stmt.all();
    const result = {};
    for (const row of rows) {
      result[row.key] = JSON.parse(row.state_json);
    }
    return result;
  }

  saveGroup(group) {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO groups (id, name, members_json, settings_json, topics_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      group.id,
      group.name,
      JSON.stringify(group.members || []),
      JSON.stringify(group.settings || {}),
      JSON.stringify(group.topics || []),
      group.createdAt || new Date().toISOString(),
      new Date().toISOString()
    );
  }

  loadGroup(id) {
    const stmt = this.db.prepare('SELECT * FROM groups WHERE id = ?');
    const row = stmt.get(id);
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      members: JSON.parse(row.members_json),
      settings: JSON.parse(row.settings_json),
      topics: JSON.parse(row.topics_json || '[]'),
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  loadAllGroups() {
    const stmt = this.db.prepare('SELECT * FROM groups');
    const rows = stmt.all();
    const result = {};
    for (const row of rows) {
      result[row.id] = {
        id: row.id,
        name: row.name,
        members: JSON.parse(row.members_json),
        settings: JSON.parse(row.settings_json),
        topics: JSON.parse(row.topics_json || '[]'),
        createdAt: row.created_at,
        updatedAt: row.updated_at
      };
    }
    return result;
  }

  deleteGroup(id) {
    const stmt = this.db.prepare('DELETE FROM groups WHERE id = ?');
    stmt.run(id);
  }

  appendEvent(event, agentId = null) {
    const stmt = this.db.prepare(`
      INSERT INTO event_log (event_type, event_json, agent_id, created_at)
      VALUES (?, ?, ?, ?)
    `);
    const result = stmt.run(event.type, JSON.stringify(event), agentId, new Date().toISOString());
    return result.lastInsertRowid;
  }

  getEventsAfter(lastId, limit = 500) {
    const stmt = this.db.prepare(`
      SELECT id, event_type, event_json, agent_id, created_at
      FROM event_log
      WHERE id > ?
      ORDER BY id ASC
      LIMIT ?
    `);
    const rows = stmt.all(lastId, limit);
    return rows.map(row => ({
      id: row.id,
      type: row.event_type,
      event: JSON.parse(row.event_json),
      agentId: row.agent_id,
      createdAt: row.created_at
    }));
  }

  getEventsByAgent(agentId, limit = 100) {
    const stmt = this.db.prepare(`
      SELECT id, event_type, event_json, created_at
      FROM event_log
      WHERE agent_id = ?
      ORDER BY id DESC
      LIMIT ?
    `);
    const rows = stmt.all(agentId, limit);
    return rows.map(row => ({
      id: row.id,
      type: row.event_type,
      event: JSON.parse(row.event_json),
      createdAt: row.created_at
    }));
  }

  saveCronJob(job) {
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO cron_jobs (id, name, schedule_json, payload_json, agent_id, claw_id, enabled, last_run, next_run, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      job.id,
      job.name,
      JSON.stringify(job.schedule),
      JSON.stringify(job.payload || {}),
      job.agentId || null,
      job.clawId || null,
      job.enabled ? 1 : 0,
      job.lastRun || null,
      job.nextRun || null,
      job.createdAt || new Date().toISOString(),
      new Date().toISOString()
    );
  }

  loadCronJob(id) {
    const stmt = this.db.prepare('SELECT * FROM cron_jobs WHERE id = ?');
    const row = stmt.get(id);
    if (!row) return null;
    return this._rowToCronJob(row);
  }

  loadAllCronJobs() {
    const stmt = this.db.prepare('SELECT * FROM cron_jobs');
    const rows = stmt.all();
    return rows.map(row => this._rowToCronJob(row));
  }

  _rowToCronJob(row) {
    return {
      id: row.id,
      name: row.name,
      schedule: JSON.parse(row.schedule_json),
      payload: JSON.parse(row.payload_json || '{}'),
      agentId: row.agent_id,
      clawId: row.claw_id,
      enabled: row.enabled === 1,
      lastRun: row.last_run,
      nextRun: row.next_run,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  deleteCronJob(id) {
    const stmt = this.db.prepare('DELETE FROM cron_jobs WHERE id = ?');
    stmt.run(id);
  }

  updateCronJobNextRun(id, nextRun) {
    const stmt = this.db.prepare(`
      UPDATE cron_jobs SET next_run = ?, updated_at = ? WHERE id = ?
    `);
    stmt.run(nextRun, new Date().toISOString(), id);
  }

  updateCronJobLastRun(id, lastRun) {
    const stmt = this.db.prepare(`
      UPDATE cron_jobs SET last_run = ?, updated_at = ? WHERE id = ?
    `);
    stmt.run(lastRun, new Date().toISOString(), id);
  }
}

module.exports = { SQLiteStore };
