const { spawn, exec, execSync, spawnSync } = require('child_process');
const path = require('path');

class SafeCommandExecutor {
  constructor(options = {}) {
    this.allowedCommands = options.allowedCommands || this._getDefaultAllowedCommands();
    this.maxTimeout = options.maxTimeout || 30000;
    this.maxOutputSize = options.maxOutputSize || 10 * 1024 * 1024;
    this.log = options.log || console.log;
    this.dangerousPatterns = [
      /[;|&`$]/,
      /\$\(/,
      /`.*`/,
      /--\w*=/,
      /rm\s+-rf/,
      />\s*\/dev\/sd/,
      /mkfs/,
      /dd\s+if=/,
      /chmod\s+777/,
      /curl.*\|\s*(sh|bash)/,
      /wget.*\|\s*(sh|bash)/,
      /eval\s*\(/,
      /require\s*\(['"]child_process['"]\)/
    ];
  }

  _getDefaultAllowedCommands() {
    return {
      git: ['log', 'status', 'diff', 'show', 'branch', 'remote'],
      npm: ['list', 'install', 'update', 'audit'],
      node: [],
      python3: ['-c', '--version'],
      python: ['-c', '--version'],
      whisper: [],
      ffmpeg: ['-i', '-y', '-ar', '-ac'],
      file: [],
      ls: ['-la', '-l', '-a'],
      cat: [],
      head: [],
      tail: [],
      wc: [],
      grep: ['-r', '-i', '-n'],
      find: ['.'],
      pwd: [],
      whoami: [],
      date: [],
      uname: []
    };
  }

  sanitizeInput(input) {
    if (typeof input !== 'string') {
      throw new Error('Input must be a string');
    }
    
    const sanitized = input.trim().replace(/[^\w\-\.\/\\:@\s]/g, '');
    
    if (sanitized !== input) {
      this.log('WARN', `[SafeExecutor] Input sanitized: "${input}" -> "${sanitized}"`);
    }
    
    return sanitized;
  }

  validateCommand(command, args = []) {
    const commandName = path.basename(command).toLowerCase();
    
    if (!this.allowedCommands[commandName]) {
      throw new Error(`Command not allowed: ${commandName}`);
    }
    
    const allowedArgs = this.allowedCommands[commandName];
    if (allowedArgs.length > 0 && args.length > 0) {
      for (const arg of args) {
        const baseArg = arg.split('=')[0].replace(/^--/, '');
        if (!allowedArgs.includes(baseArg) && !allowedArgs.includes(arg)) {
          this.log('WARN', `[SafeExecutor] Argument not in whitelist for ${commandName}: ${arg}`);
        }
      }
    }
    
    for (const pattern of this.dangerousPatterns) {
      const fullCommand = `${command} ${args.join(' ')}`;
      if (pattern.test(fullCommand)) {
        throw new Error(`Dangerous pattern detected in command: ${pattern}`);
      }
    }
    
    for (const arg of args) {
      if (arg.length > 1000) {
        throw new Error(`Argument too long: ${arg.substring(0, 50)}...`);
      }
    }
    
    return true;
  }

  async safeSpawn(command, args = [], options = {}) {
    try {
      this.validateCommand(command, args);
      
      const sanitizedArgs = args.map(arg => this.sanitizeInput(arg));
      
      const spawnOptions = {
        ...options,
        timeout: options.timeout || this.maxTimeout,
        maxBuffer: this.maxOutputSize,
        env: { ...process.env, ...(options.env || {}) },
        cwd: options.cwd || process.cwd(),
        detached: false,
        stdio: ['pipe', 'pipe', 'pipe']
      };
      
      this.log('DEBUG', `[SafeExecutor] Executing: ${command} ${sanitizedArgs.join(' ')}`);
      
      return new Promise((resolve, reject) => {
        const childProcess = spawn(command, sanitizedArgs, spawnOptions);
        
        let stdout = '';
        let stderr = '';
        
        childProcess.stdout.on('data', (data) => {
          stdout += data.toString();
          if (stdout.length > this.maxOutputSize) {
            childProcess.kill();
            reject(new Error('Output size exceeded'));
          }
        });
        
        childProcess.stderr.on('data', (data) => {
          stderr += data.toString();
        });
        
        childProcess.on('error', (error) => {
          this.log('ERROR', `[SafeExecutor] Spawn error: ${error.message}`);
          reject(error);
        });
        
        childProcess.on('close', (code) => {
          if (code === 0) {
            resolve({ stdout: stdout.trim(), stderr: stderr.trim(), code });
          } else {
            reject(new Error(`Command failed with code ${code}: ${stderr.trim()}`));
          }
        });
        
        if (spawnOptions.timeout) {
          setTimeout(() => {
            if (!childProcess.killed) {
              childProcess.kill('SIGTERM');
              reject(new Error(`Command timed out after ${spawnOptions.timeout}ms`));
            }
          }, spawnOptions.timeout);
        }
      });
    } catch (error) {
      this.log('ERROR', `[SafeExecutor] Validation error: ${error.message}`);
      throw error;
    }
  }

  safeExecSync(command, options = {}) {
    const parts = command.split(/\s+/);
    const cmd = parts[0];
    const args = parts.slice(1);
    
    this.validateCommand(cmd, args);
    const sanitizedCommand = [cmd, ...args.map(arg => this.sanitizeInput(arg))].join(' ');
    
    try {
      this.log('DEBUG', `[SafeExecutor] Executing sync: ${sanitizedCommand}`);
      
      const result = execSync(sanitizedCommand, {
        ...options,
        timeout: options.timeout || this.maxTimeout,
        maxBuffer: this.maxOutputSize,
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'pipe']
      });
      
      return result.trim();
    } catch (error) {
      this.log('ERROR', `[SafeExecutor] Sync execution error: ${error.message}`);
      throw error;
    }
  }

  safeExec(command, options = {}) {
    return new Promise((resolve, reject) => {
      const parts = command.split(/\s+/);
      const cmd = parts[0];
      const args = parts.slice(1);
      
      try {
        this.validateCommand(cmd, args);
        const sanitizedCommand = [cmd, ...args.map(arg => this.sanitizeInput(arg))].join(' ');
        
        this.log('DEBUG', `[SafeExecutor] Executing async: ${sanitizedCommand}`);
        
        exec(sanitizedCommand, {
          ...options,
          timeout: options.timeout || this.maxTimeout,
          maxBuffer: this.maxOutputSize,
          encoding: 'utf8'
        }, (error, stdout, stderr) => {
          if (error) {
            this.log('ERROR', `[SafeExecutor] Async execution error: ${error.message}`);
            reject(error);
          } else {
            resolve({ stdout: stdout.trim(), stderr: stderr.trim() });
          }
        });
      } catch (error) {
        reject(error);
      }
    });
  }

  addAllowedCommand(command, args = []) {
    this.allowedCommands[command.toLowerCase()] = args;
    this.log('INFO', `[SafeExecutor] Added allowed command: ${command} [${args.join(', ')}]`);
  }

  removeAllowedCommand(command) {
    delete this.allowedCommands[command.toLowerCase()];
    this.log('INFO', `[SafeExecutor] Removed command: ${command}`);
  }

  getStats() {
    return {
      allowedCommands: Object.keys(this.allowedCommands),
      totalAllowed: Object.keys(this.allowedCommands).length,
      maxTimeout: this.maxTimeout,
      maxOutputSize: this.maxOutputSize
    };
  }
}

module.exports = { SafeCommandExecutor };
