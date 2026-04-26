const fs = require('fs');
const path = require('path');
const config = require('../config/evolution-config');

class CheckpointManager {
  constructor(options = {}) {
    this.dbPath = options.dbPath || path.resolve(config.checkpoint.dbPath);
    this.maxCheckpoints = config.checkpoint.maxCheckpoints;
    this.retentionDays = config.checkpoint.retentionDays;
    this.db = null;
    this.initialized = false;
  }

  async initialize() {
    if (this.initialized) return this;

    const dbDir = path.dirname(this.dbPath);
    if (!fs.existsSync(dbDir)) {
      fs.mkdirSync(dbDir, { recursive: true });
    }

    this.db = new Map();
    this.initialized = true;
    console.log('[CheckpointManager] Initialized');
    return this;
  }

  _getCheckpointKey(type, id) {
    return `${type}:${id}`;
  }

  async saveCheckpoint(type, id, data) {
    if (!this.initialized) await this.initialize();

    const key = this._getCheckpointKey(type, id);
    const checkpoint = {
      type,
      id,
      data,
      timestamp: Date.now(),
      version: 1
    };

    this.db.set(key, checkpoint);
    
    await this._persistCheckpoint(checkpoint);
    
    console.log(`[CheckpointManager] Saved checkpoint: ${key}`);
    return checkpoint;
  }

  async _persistCheckpoint(checkpoint) {
    const checkpointDir = path.join(path.dirname(this.dbPath), 'checkpoints');
    if (!fs.existsSync(checkpointDir)) {
      fs.mkdirSync(checkpointDir, { recursive: true });
    }

    const filePath = path.join(checkpointDir, `${checkpoint.type}_${checkpoint.id}.json`);
    fs.writeFileSync(filePath, JSON.stringify(checkpoint, null, 2));
  }

  async loadCheckpoint(type, id) {
    if (!this.initialized) await this.initialize();

    const key = this._getCheckpointKey(type, id);
    
    let checkpoint = this.db.get(key);
    
    if (!checkpoint) {
      checkpoint = await this._loadFromDisk(type, id);
      if (checkpoint) {
        this.db.set(key, checkpoint);
      }
    }

    return checkpoint;
  }

  async _loadFromDisk(type, id) {
    const checkpointDir = path.join(path.dirname(this.dbPath), 'checkpoints');
    const filePath = path.join(checkpointDir, `${type}_${id}.json`);

    if (!fs.existsSync(filePath)) {
      return null;
    }

    try {
      const content = fs.readFileSync(filePath, 'utf-8');
      return JSON.parse(content);
    } catch (error) {
      console.error(`[CheckpointManager] Failed to load checkpoint from disk:`, error.message);
      return null;
    }
  }

  async deleteCheckpoint(type, id) {
    if (!this.initialized) await this.initialize();

    const key = this._getCheckpointKey(type, id);
    this.db.delete(key);

    const checkpointDir = path.join(path.dirname(this.dbPath), 'checkpoints');
    const filePath = path.join(checkpointDir, `${type}_${id}.json`);

    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }

    console.log(`[CheckpointManager] Deleted checkpoint: ${key}`);
  }

  async getLatestCheckpoint(type) {
    if (!this.initialized) await this.initialize();

    let latest = null;
    let latestTime = 0;

    for (const [key, checkpoint] of this.db.entries()) {
      if (checkpoint.type === type && checkpoint.timestamp > latestTime) {
        latest = checkpoint;
        latestTime = checkpoint.timestamp;
      }
    }

    return latest;
  }

  async getCheckpointsByType(type) {
    if (!this.initialized) await this.initialize();

    const checkpoints = [];
    for (const [key, checkpoint] of this.db.entries()) {
      if (checkpoint.type === type) {
        checkpoints.push(checkpoint);
      }
    }

    return checkpoints.sort((a, b) => b.timestamp - a.timestamp);
  }

  async getAllCheckpoints() {
    if (!this.initialized) await this.initialize();

    return Array.from(this.db.values()).sort((a, b) => b.timestamp - a.timestamp);
  }

  async cleanOldCheckpoints() {
    if (!this.initialized) await this.initialize();

    const now = Date.now();
    const retentionMs = this.retentionDays * 24 * 60 * 60 * 1000;
    let cleaned = 0;

    for (const [key, checkpoint] of this.db.entries()) {
      if (now - checkpoint.timestamp > retentionMs) {
        await this.deleteCheckpoint(checkpoint.type, checkpoint.id);
        cleaned++;
      }
    }

    const allCheckpoints = await this.getAllCheckpoints();
    if (allCheckpoints.length > this.maxCheckpoints) {
      const toRemove = allCheckpoints.slice(this.maxCheckpoints);
      for (const checkpoint of toRemove) {
        await this.deleteCheckpoint(checkpoint.type, checkpoint.id);
        cleaned++;
      }
    }

    console.log(`[CheckpointManager] Cleaned ${cleaned} old checkpoints`);
    return cleaned;
  }

  async saveEvolutionState(state) {
    return this.saveCheckpoint('evolution_state', 'current', state);
  }

  async loadEvolutionState() {
    return this.loadCheckpoint('evolution_state', 'current');
  }

  async savePendingApprovals(approvals) {
    return this.saveCheckpoint('pending_approvals', 'queue', approvals);
  }

  async loadPendingApprovals() {
    const checkpoint = await this.loadCheckpoint('pending_approvals', 'queue');
    return checkpoint?.data || [];
  }

  async saveExperimentResult(experimentId, result) {
    return this.saveCheckpoint('experiment', experimentId, result);
  }

  async loadExperimentResult(experimentId) {
    return this.loadCheckpoint('experiment', experimentId);
  }

  async saveDiscoverySession(sessionId, discoveries) {
    return this.saveCheckpoint('discovery', sessionId, discoveries);
  }

  async loadDiscoverySession(sessionId) {
    return this.loadCheckpoint('discovery', sessionId);
  }

  getStats() {
    return {
      totalCheckpoints: this.db.size,
      initialized: this.initialized,
      dbPath: this.dbPath
    };
  }

  async saveDirection(direction) {
    return this.saveCheckpoint('direction', direction.id, direction);
  }

  async getDirections(status) {
    if (!this.initialized) await this.initialize();
    
    const directions = [];
    for (const [key, checkpoint] of this.db.entries()) {
      if (checkpoint.type === 'direction') {
        if (!status || checkpoint.data.status === status) {
          directions.push(checkpoint.data);
        }
      }
    }
    return directions.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  }

  async updateDirectionStatus(id, status) {
    const checkpoint = await this.loadCheckpoint('direction', id);
    if (checkpoint) {
      checkpoint.data.status = status;
      checkpoint.data.updatedAt = new Date().toISOString();
      await this.saveCheckpoint('direction', id, checkpoint.data);
      return true;
    }
    return false;
  }

  async saveExperiment(experiment) {
    return this.saveCheckpoint('experiment', experiment.id, experiment);
  }

  async getExperiments() {
    if (!this.initialized) await this.initialize();
    
    const experiments = [];
    for (const [key, checkpoint] of this.db.entries()) {
      if (checkpoint.type === 'experiment') {
        experiments.push(checkpoint.data);
      }
    }
    return experiments.sort((a, b) => new Date(b.completedAt) - new Date(a.completedAt));
  }

  async saveGeneratedAgent(agent) {
    return this.saveCheckpoint('generated_agent', agent.id, agent);
  }

  async getGeneratedAgents() {
    if (!this.initialized) await this.initialize();
    
    const agents = [];
    for (const [key, checkpoint] of this.db.entries()) {
      if (checkpoint.type === 'generated_agent') {
        agents.push(checkpoint.data);
      }
    }
    return agents;
  }
}

module.exports = { CheckpointManager };
