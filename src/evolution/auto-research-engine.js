const { execSync, exec } = require('child_process');
const path = require('path');
const fs = require('fs');
const evolutionConfig = require('../config/evolution-config');

class AutoResearchEngine {
  constructor(config = {}) {
    this.config = { ...evolutionConfig.gpu, ...config };
    this.enabled = this.config.enabled;
    this.autoresearchPath = path.resolve(this.config.autoresearchPath);
    this.timeBudget = this.config.timeBudget;
    this.baselineValBpb = this.config.baselineValBpb;
    this.isRunning = false;
    this.lastResult = null;
  }

  async checkGpuAvailable() {
    try {
      const result = execSync('nvidia-smi --query-gpu=name,memory.total --format=csv,noheader', {
        encoding: 'utf-8',
        timeout: 5000
      });
      
      const [name, memory] = result.trim().split(',');
      console.log(`[AutoResearchEngine] GPU detected: ${name.trim()}, Memory: ${memory.trim()}`);
      
      return {
        available: true,
        name: name.trim(),
        memory: memory.trim()
      };
    } catch (error) {
      console.warn('[AutoResearchEngine] GPU not available:', error.message);
      return { available: false };
    }
  }

  async checkAutoResearchInstalled() {
    const trainPath = path.join(this.autoresearchPath, 'train.py');
    const preparePath = path.join(this.autoresearchPath, 'prepare.py');
    
    return fs.existsSync(trainPath) && fs.existsSync(preparePath);
  }

  async prepareData() {
    if (!await this.checkAutoResearchInstalled()) {
      throw new Error('AutoResearch not installed. Please clone and setup first.');
    }

    const dataDir = path.join(this.autoresearchPath, 'data');
    if (fs.existsSync(dataDir)) {
      console.log('[AutoResearchEngine] Data already prepared');
      return { success: true, cached: true };
    }

    return new Promise((resolve, reject) => {
      console.log('[AutoResearchEngine] Preparing training data...');
      
      const process = exec('uv run prepare.py', {
        cwd: this.autoresearchPath,
        env: { ...process.env, CUDA_VISIBLE_DEVICES: this.config.deviceId },
        timeout: 600000
      });

      let output = '';
      
      process.stdout.on('data', (data) => {
        output += data;
        console.log(`[AutoResearchEngine] ${data.toString().trim()}`);
      });

      process.stderr.on('data', (data) => {
        output += data;
        console.error(`[AutoResearchEngine] ${data.toString().trim()}`);
      });

      process.on('close', (code) => {
        if (code === 0) {
          resolve({ success: true, output });
        } else {
          reject(new Error(`Prepare failed with code ${code}: ${output}`));
        }
      });

      process.on('error', reject);
    });
  }

  async runExperiment(experimentConfig = {}) {
    if (!this.enabled) {
      return { success: false, error: 'GPU training disabled' };
    }

    if (this.isRunning) {
      return { success: false, error: 'Another experiment is running' };
    }

    const gpuStatus = await this.checkGpuAvailable();
    if (!gpuStatus.available) {
      return { success: false, error: 'GPU not available' };
    }

    this.isRunning = true;
    const startTime = Date.now();

    try {
      const result = await this._executeTraining(experimentConfig);
      const duration = (Date.now() - startTime) / 1000;

      this.lastResult = {
        ...result,
        duration,
        timestamp: new Date().toISOString(),
        gpu: gpuStatus
      };

      return this.lastResult;
    } catch (error) {
      console.error('[AutoResearchEngine] Experiment failed:', error.message);
      return {
        success: false,
        error: error.message,
        duration: (Date.now() - startTime) / 1000
      };
    } finally {
      this.isRunning = false;
    }
  }

  async _executeTraining(experimentConfig) {
    return new Promise((resolve, reject) => {
      console.log(`[AutoResearchEngine] Starting training (time budget: ${this.timeBudget}s)...`);

      const env = {
        ...process.env,
        CUDA_DEVICE_ORDER: 'PCI_BUS_ID',
        CUDA_VISIBLE_DEVICES: this.config.deviceId,
        TIME_BUDGET: this.timeBudget.toString(),
        DEVICE_BATCH_SIZE: '32'
      };

      if (experimentConfig.depth) env.DEPTH = experimentConfig.depth.toString();
      if (experimentConfig.headDim) env.HEAD_DIM = experimentConfig.headDim.toString();
      if (experimentConfig.deviceBatchSize) env.DEVICE_BATCH_SIZE = experimentConfig.deviceBatchSize.toString();

      const trainingProcess = exec('.venv/bin/python train.py', {
        cwd: this.autoresearchPath,
        env,
        timeout: (this.timeBudget + 60) * 1000
      });

      let stdout = '';
      let stderr = '';
      let valBpb = null;
      let peakVram = null;
      let numSteps = null;

      trainingProcess.stdout.on('data', (data) => {
        stdout += data;
        const lines = data.toString().split('\n');
        
        for (const line of lines) {
          if (line.includes('val_bpb')) {
            const match = line.match(/val_bpb[=:\s]+([0-9.]+)/);
            if (match) valBpb = parseFloat(match[1]);
          }
          if (line.includes('peak_vram')) {
            const match = line.match(/peak_vram[=:\s]+([0-9.]+)/);
            if (match) peakVram = parseFloat(match[1]);
          }
          if (line.includes('num_steps')) {
            const match = line.match(/num_steps[=:\s]+([0-9]+)/);
            if (match) numSteps = parseInt(match[1]);
          }
          
          console.log(`[AutoResearch] ${line}`);
        }
      });

      trainingProcess.stderr.on('data', (data) => {
        stderr += data;
        console.error(`[AutoResearch Error] ${data.toString().trim()}`);
      });

      trainingProcess.on('close', (code) => {
        if (code === 0 || valBpb !== null) {
          const improvement = valBpb !== null && valBpb < this.baselineValBpb;
          
          resolve({
            success: true,
            valBpb,
            peakVram,
            numSteps,
            improvement: improvement ? ((this.baselineValBpb - valBpb) / this.baselineValBpb * 100).toFixed(2) + '%' : null,
            shouldKeep: improvement,
            stdout: stdout.slice(-2000),
            stderr: stderr.slice(-500)
          });
        } else {
          reject(new Error(`Training failed with code ${code}: ${stderr.slice(-500)}`));
        }
      });

      trainingProcess.on('error', reject);
    });
  }

  async rollback() {
    try {
      execSync('git checkout -- .', {
        cwd: this.autoresearchPath,
        timeout: 30000
      });
      
      console.log('[AutoResearchEngine] Rollback completed');
      return { success: true };
    } catch (error) {
      console.error('[AutoResearchEngine] Rollback failed:', error.message);
      return { success: false, error: error.message };
    }
  }

  async commitChanges(message) {
    try {
      execSync(`git add -A && git commit -m "${message}"`, {
        cwd: this.autoresearchPath,
        timeout: 30000
      });
      
      console.log('[AutoResearchEngine] Changes committed');
      return { success: true };
    } catch (error) {
      console.error('[AutoResearchEngine] Commit failed:', error.message);
      return { success: false, error: error.message };
    }
  }

  getStatus() {
    return {
      enabled: this.enabled,
      isRunning: this.isRunning,
      lastResult: this.lastResult,
      autoresearchPath: this.autoresearchPath
    };
  }
}

module.exports = { AutoResearchEngine };
