const { spawnSync } = require('child_process');
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_PATH = process.env.DATA_PATH || '/mnt/mep/mgchat/storage-lite';

function validateKey(key) {
  if (typeof key !== 'string') {
    throw new Error('Key must be a string');
  }
  if (key.length === 0 || key.length > 256) {
    throw new Error('Key length must be between 1 and 256 characters');
  }
  if (!/^[a-zA-Z0-9_-]+$/.test(key)) {
    throw new Error('Key can only contain alphanumeric characters, underscores, and hyphens');
  }
  return key;
}

function validateValue(value) {
  if (typeof value !== 'string') {
    throw new Error('Value must be a string');
  }
  if (value.length > 65536) {
    throw new Error('Value length must not exceed 65536 characters');
  }
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value)) {
    throw new Error('Value contains invalid control characters');
  }
  return value;
}

class SecretManager {
  constructor() {
    this.serviceName = 'mgchat-lite';
    this.cache = new Map();
    this.configPath = path.join(DATA_PATH, 'secrets.enc');
    this.key = null;
    this.platform = os.platform();
    this.keychainAvailable = null;
  }

  async init() {
    this.keychainAvailable = await this.checkKeychainAvailable();
    if (!this.keychainAvailable) {
      this.key = this.deriveKey();
    }
    return this;
  }

  async checkKeychainAvailable() {
    try {
      if (this.platform === 'darwin') {
        spawnSync('security', ['find-generic-password', '-s', 'test', '-w'], { 
          stdio: 'ignore',
          shell: false
        });
        return true;
      } else if (this.platform === 'linux') {
        try {
          spawnSync('which', ['secret-tool'], { stdio: 'ignore', shell: false });
          return true;
        } catch {
          return false;
        }
      } else if (this.platform === 'win32') {
        return true;
      }
    } catch {
      return false;
    }
    return false;
  }

  deriveKey() {
    const machineId = this.getMachineId();
    const salt = 'mgchat-lite-secrets-v1';
    return crypto.pbkdf2Sync(machineId, salt, 100000, 32, 'sha256');
  }

  getMachineId() {
    const hostname = os.hostname();
    const cpus = os.cpus();
    const cpuModel = cpus.length > 0 ? cpus[0].model : 'unknown';
    const totalMem = os.totalmem();
    const platform = this.platform;
    const arch = os.arch();
    
    return `${hostname}-${cpuModel}-${totalMem}-${platform}-${arch}`;
  }

  async store(key, value) {
    validateKey(key);
    validateValue(value);
    
    this.cache.set(key, value);
    
    if (this.keychainAvailable) {
      return this.storeToKeychain(key, value);
    } else {
      return this.storeEncrypted(key, value);
    }
  }

  async storeToKeychain(key, value) {
    try {
      if (this.platform === 'darwin') {
        spawnSync('security', [
          'add-generic-password',
          '-a', this.serviceName,
          '-s', key,
          '-w', value,
          '-U'
        ], { 
          stdio: 'ignore',
          shell: false
        });
        return { success: true };
      } else if (this.platform === 'linux') {
        spawnSync('secret-tool', [
          'store',
          '--label=' + key,
          'service', this.serviceName,
          'key', key
        ], { 
          input: value + '\n',
          stdio: ['pipe', 'ignore', 'ignore'],
          shell: false
        });
        return { success: true };
      } else if (this.platform === 'win32') {
        spawnSync('cmdkey', [
          '/generic:' + this.serviceName + '/' + key,
          '/user:' + key,
          '/pass:' + value
        ], { 
          stdio: 'ignore',
          shell: true
        });
        return { success: true };
      }
    } catch (e) {
      console.error('Keychain store error:', e.message);
      return this.storeEncrypted(key, value);
    }
    
    return { success: false, error: 'Unsupported platform' };
  }

  storeEncrypted(key, value) {
    try {
      let secrets = {};
      
      if (fs.existsSync(this.configPath)) {
        const data = fs.readFileSync(this.configPath, 'utf8');
        try {
          secrets = JSON.parse(data);
        } catch {
          secrets = {};
        }
      }
      
      secrets[key] = this.encrypt(value);
      
      const dir = path.dirname(this.configPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      
      fs.writeFileSync(this.configPath, JSON.stringify(secrets, null, 2), { mode: 0o600 });
      return { success: true };
    } catch (e) {
      console.error('Encrypted store error:', e.message);
      return { success: false, error: e.message };
    }
  }

  async retrieve(key) {
    validateKey(key);
    
    if (this.cache.has(key)) {
      return this.cache.get(key);
    }
    
    let value = null;
    
    if (this.keychainAvailable) {
      value = await this.retrieveFromKeychain(key);
    }
    
    if (!value) {
      value = this.retrieveEncrypted(key);
    }
    
    if (value) {
      this.cache.set(key, value);
    }
    
    return value;
  }

  async retrieveFromKeychain(key) {
    try {
      if (this.platform === 'darwin') {
        const result = spawnSync('security', [
          'find-generic-password',
          '-a', this.serviceName,
          '-s', key,
          '-w'
        ], { 
          encoding: 'utf8',
          shell: false
        });
        if (result.status === 0 && result.stdout) {
          return result.stdout.trim();
        }
        return null;
      } else if (this.platform === 'linux') {
        const result = spawnSync('secret-tool', [
          'lookup',
          'service', this.serviceName,
          'key', key
        ], { 
          encoding: 'utf8',
          shell: false
        });
        if (result.status === 0 && result.stdout) {
          return result.stdout.trim();
        }
        return null;
      } else if (this.platform === 'win32') {
        return null;
      }
    } catch {
      return null;
    }
    
    return null;
  }

  retrieveEncrypted(key) {
    try {
      if (!fs.existsSync(this.configPath)) {
        return null;
      }
      
      const data = fs.readFileSync(this.configPath, 'utf8');
      const secrets = JSON.parse(data);
      
      if (secrets[key]) {
        return this.decrypt(secrets[key]);
      }
    } catch (e) {
      console.error('Encrypted retrieve error:', e.message);
    }
    
    return null;
  }

  async delete(key) {
    validateKey(key);
    
    this.cache.delete(key);
    
    if (this.keychainAvailable) {
      try {
        if (this.platform === 'darwin') {
          spawnSync('security', [
            'delete-generic-password',
            '-a', this.serviceName,
            '-s', key
          ], { 
            stdio: 'ignore',
            shell: false
          });
        } else if (this.platform === 'linux') {
          spawnSync('secret-tool', [
            'clear',
            'service', this.serviceName,
            'key', key
          ], { 
            stdio: 'ignore',
            shell: false
          });
        } else if (this.platform === 'win32') {
          spawnSync('cmdkey', [
            '/delete:' + this.serviceName + '/' + key
          ], { 
            stdio: 'ignore',
            shell: true
          });
        }
      } catch {
        // Ignore errors
      }
    }
    
    this.deleteEncrypted(key);
    
    return { success: true };
  }

  deleteEncrypted(key) {
    try {
      if (!fs.existsSync(this.configPath)) {
        return;
      }
      
      const data = fs.readFileSync(this.configPath, 'utf8');
      const secrets = JSON.parse(data);
      
      if (secrets[key]) {
        delete secrets[key];
        fs.writeFileSync(this.configPath, JSON.stringify(secrets, null, 2), { mode: 0o600 });
      }
    } catch {
      // Ignore errors
    }
  }

  encrypt(text) {
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    
    let encrypted = cipher.update(text, 'utf8', 'hex');
    encrypted += cipher.final('hex');
    
    const authTag = cipher.getAuthTag();
    
    return iv.toString('hex') + ':' + authTag.toString('hex') + ':' + encrypted;
  }

  decrypt(encrypted) {
    try {
      const parts = encrypted.split(':');
      if (parts.length !== 3) {
        return null;
      }
      
      const iv = Buffer.from(parts[0], 'hex');
      const authTag = Buffer.from(parts[1], 'hex');
      const data = parts[2];
      
      const decipher = crypto.createDecipheriv('aes-256-gcm', this.key, iv);
      decipher.setAuthTag(authTag);
      
      let decrypted = decipher.update(data, 'hex', 'utf8');
      decrypted += decipher.final('utf8');
      
      return decrypted;
    } catch {
      return null;
    }
  }

  async list() {
    const keys = new Set();
    
    if (this.keychainAvailable) {
      try {
        if (this.platform === 'darwin') {
          const result = spawnSync('security', ['dump-keychain'], { 
            encoding: 'utf8',
            shell: false
          });
          if (result.status === 0 && result.stdout) {
            const lines = result.stdout.split('\n');
            let foundService = false;
            for (const line of lines) {
              if (line.includes(this.serviceName)) {
                foundService = true;
              }
              if (foundService && line.includes('svce<blob>=')) {
                const match = line.match(/svce<blob>="?([^"\n]+)"?/);
                if (match && match[1]) {
                  keys.add(match[1].trim());
                }
                foundService = false;
              }
            }
          }
        }
      } catch {
        // Ignore
      }
    }
    
    try {
      if (fs.existsSync(this.configPath)) {
        const data = fs.readFileSync(this.configPath, 'utf8');
        const secrets = JSON.parse(data);
        Object.keys(secrets).forEach(k => keys.add(k));
      }
    } catch {
      // Ignore
    }
    
    return Array.from(keys);
  }

  getStatus() {
    return {
      platform: this.platform,
      keychainAvailable: this.keychainAvailable,
      storageType: this.keychainAvailable ? 'keychain' : 'encrypted-file',
      cacheSize: this.cache.size
    };
  }
}

module.exports = { SecretManager };
