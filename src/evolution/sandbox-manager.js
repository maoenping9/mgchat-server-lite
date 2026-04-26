const { exec } = require('child_process');
const path = require('path');
const fs = require('fs');
const config = require('../config/evolution-config');

class SandboxManager {
  constructor(options = {}) {
    this.config = { ...config.sandbox, ...options };
    this.workDir = path.resolve(this.config.workDir || './data/evolution/sandbox');
    this.activeProcesses = new Map();
    this.initialized = false;
  }

  async initialize() {
    if (this.initialized) return this;

    if (!fs.existsSync(this.workDir)) {
      fs.mkdirSync(this.workDir, { recursive: true });
    }

    this.initialized = true;
    console.log('[SandboxManager] Initialized');
    return this;
  }

  async execute(command, args = [], options = {}) {
    if (!this.initialized) await this.initialize();

    const processId = `proc_${Date.now()}`;
    const timeout = options.timeout || this.config.timeout || 300000;
    const maxMemory = options.maxMemoryMB || this.config.maxMemoryMB || 512;

    return new Promise((resolve, reject) => {
      const startTime = Date.now();
      let stdout = '';
      let stderr = '';
      let timedOut = false;

      const proc = exec(
        `${command} ${args.join(' ')}`,
        {
          cwd: options.cwd || this.workDir,
          timeout,
          maxBuffer: 10 * 1024 * 1024,
          env: {
            ...process.env,
            NODE_OPTIONS: `--max-old-space-size=${maxMemory}`
          }
        },
        (error, stdoutData, stderrData) => {
          stdout = stdoutData || '';
          stderr = stderrData || '';
          
          this.activeProcesses.delete(processId);

          if (timedOut) {
            resolve({
              success: false,
              error: 'Process timed out',
              stdout,
              stderr,
              exitCode: -1,
              duration: Date.now() - startTime
            });
          } else if (error) {
            resolve({
              success: false,
              error: error.message,
              stdout,
              stderr,
              exitCode: error.code || 1,
              duration: Date.now() - startTime
            });
          } else {
            resolve({
              success: true,
              stdout,
              stderr,
              exitCode: 0,
              duration: Date.now() - startTime
            });
          }
        }
      );

      this.activeProcesses.set(processId, {
        pid: proc.pid,
        command,
        args,
        startTime,
        proc
      });

      proc.on('error', (err) => {
        this.activeProcesses.delete(processId);
        resolve({
          success: false,
          error: err.message,
          stdout: '',
          stderr: err.message,
          exitCode: 1,
          duration: Date.now() - startTime
        });
      });
    });
  }

  getActiveProcesses() {
    const processes = [];
    for (const [id, info] of this.activeProcesses) {
      processes.push({
        id,
        pid: info.pid,
        command: info.command,
        args: info.args,
        startTime: info.startTime,
        duration: Date.now() - info.startTime
      });
    }
    return processes;
  }

  async killProcess(processId) {
    const info = this.activeProcesses.get(processId);
    if (info && info.proc) {
      info.proc.kill('SIGTERM');
      this.activeProcesses.delete(processId);
      return true;
    }
    return false;
  }

  async cleanWorkDir() {
    if (fs.existsSync(this.workDir)) {
      const files = fs.readdirSync(this.workDir);
      for (const file of files) {
        const filePath = path.join(this.workDir, file);
        try {
          if (fs.statSync(filePath).isDirectory()) {
            fs.rmSync(filePath, { recursive: true });
          } else {
            fs.unlinkSync(filePath);
          }
        } catch (e) {
          console.error(`[SandboxManager] Failed to clean ${filePath}:`, e.message);
        }
      }
    }
  }

  close() {
    for (const [id, info] of this.activeProcesses) {
      if (info.proc) {
        info.proc.kill('SIGTERM');
      }
    }
    this.activeProcesses.clear();
    console.log('[SandboxManager] Closed');
  }
}

module.exports = { SandboxManager };
