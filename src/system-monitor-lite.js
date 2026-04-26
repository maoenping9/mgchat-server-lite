const { execSync, exec } = require('child_process');
const fs = require('fs');

class SystemMonitor {
  constructor() {
    this.cache = {
      data: null,
      timestamp: 0,
      ttl: 2000
    };
    this.config = {
      enabled: true,
      items: ['cpu_temp', 'memory', 'gpu_temp', 'gpu_usage', 'disk'],
      refreshInterval: 3000,
      displayFormat: 'compact'
    };
    this.configPath = '/mnt/mep/mgchat/storage-lite/config/system-monitor.json';
    this.loadConfig();
  }

  loadConfig() {
    try {
      if (fs.existsSync(this.configPath)) {
        const data = JSON.parse(fs.readFileSync(this.configPath, 'utf8'));
        this.config = { ...this.config, ...data };
      }
    } catch (e) {
      console.error('[SystemMonitor] 加载配置失败:', e.message);
    }
  }

  saveConfig() {
    try {
      const dir = '/mnt/mep/mgchat/storage-lite/config';
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(this.configPath, JSON.stringify(this.config, null, 2));
    } catch (e) {
      console.error('[SystemMonitor] 保存配置失败:', e.message);
    }
  }

  getConfig() {
    return this.config;
  }

  setConfig(newConfig) {
    this.config = { ...this.config, ...newConfig };
    this.saveConfig();
    return this.config;
  }

  async getCpuTemp() {
    try {
      const cpuTemps = [];
      
      try {
        const output = execSync('sensors 2>/dev/null', {
          encoding: 'utf8',
          timeout: 2000
        });
        
        const k10tempBlocks = output.split('\n\n').filter(block => block.includes('k10temp'));
        
        for (const block of k10tempBlocks) {
          const tctlMatch = block.match(/Tctl:\s*\+?(\d+\.?\d*)°C?/);
          if (tctlMatch) {
            cpuTemps.push(Math.round(parseFloat(tctlMatch[1])));
          }
        }
        
        if (cpuTemps.length > 0) {
          return cpuTemps;
        }
        
        const packageMatches = output.matchAll(/Package id \d+:\s*\+?(\d+\.?\d*)°C?/g);
        for (const match of packageMatches) {
          cpuTemps.push(Math.round(parseFloat(match[1])));
        }
        
        if (cpuTemps.length > 0) {
          return cpuTemps;
        }
      } catch (e) {
      }

      const hwmonBase = '/sys/class/hwmon';
      if (fs.existsSync(hwmonBase)) {
        const hwmonDirs = fs.readdirSync(hwmonBase).filter(d => d.startsWith('hwmon'));
        
        for (const dir of hwmonDirs) {
          const namePath = `${hwmonBase}/${dir}/name`;
          const tempPath = `${hwmonBase}/${dir}/temp1_input`;
          
          if (fs.existsSync(namePath) && fs.existsSync(tempPath)) {
            const name = fs.readFileSync(namePath, 'utf8').trim();
            if (name.includes('k10temp') || name.includes('coretemp')) {
              const temp = parseInt(fs.readFileSync(tempPath, 'utf8').trim(), 10) / 1000;
              if (temp > 0 && temp < 150) {
                cpuTemps.push(Math.round(temp));
              }
            }
          }
        }
        
        if (cpuTemps.length > 0) {
          return cpuTemps.sort((a, b) => a - b);
        }
      }

      return cpuTemps.length > 0 ? cpuTemps : null;
    } catch (e) {
      return null;
    }
  }

  async getCpuUsage() {
    return new Promise((resolve) => {
      exec("top -bn1 | grep 'Cpu(s)' | awk '{print $2}' | cut -d'%' -f1", {
        timeout: 2000
      }, (error, stdout) => {
        if (error) {
          resolve(null);
          return;
        }
        const usage = parseFloat(stdout.trim());
        resolve(isNaN(usage) ? null : Math.round(usage));
      });
    });
  }

  async getGpuInfo() {
    try {
      const output = execSync(
        'nvidia-smi --query-gpu=temperature.gpu,memory.used,memory.total,utilization.gpu --format=csv,noheader,nounits 2>/dev/null',
        { encoding: 'utf8', timeout: 3000 }
      );

      const lines = output.trim().split('\n');
      return lines.map((line, index) => {
        const parts = line.split(',').map(p => p.trim());
        return {
          id: index,
          temp: parts[0] ? parseInt(parts[0], 10) : null,
          memUsed: parts[1] ? parseInt(parts[1], 10) : null,
          memTotal: parts[2] ? parseInt(parts[2], 10) : null,
          utilization: parts[3] ? parseInt(parts[3], 10) : null
        };
      });
    } catch (e) {
      return [];
    }
  }

  async getMemoryInfo() {
    try {
      const output = execSync('free -m 2>/dev/null', { encoding: 'utf8', timeout: 1000 });
      const lines = output.trim().split('\n');

      let memLine = lines.find(l => l.startsWith('Mem:') || l.startsWith('内存:'));
      if (!memLine && lines.length > 1) {
        memLine = lines[1];
      }

      if (memLine) {
        const parts = memLine.split(/\s+/);
        const total = parseInt(parts[1], 10);
        const used = parseInt(parts[2], 10);
        const available = parseInt(parts[6] || parts[3], 10);

        return {
          total: Math.round(total / 1024),
          used: Math.round(used / 1024),
          available: Math.round(available / 1024),
          percent: total > 0 ? Math.round((used / total) * 100) : 0
        };
      }
      return null;
    } catch (e) {
      return null;
    }
  }

  async getDiskInfo() {
    try {
      const output = execSync('df -h 2>/dev/null | grep -E "^/dev"', {
        encoding: 'utf8',
        timeout: 2000
      });

      const lines = output.trim().split('\n');
      const disks = [];

      for (const line of lines) {
        const parts = line.split(/\s+/);
        if (parts.length >= 6) {
          const mountPoint = parts[5];
          if (mountPoint === '/' || mountPoint.startsWith('/mnt') || mountPoint.startsWith('/home')) {
            disks.push({
              mount: mountPoint,
              total: parts[1],
              used: parts[2],
              available: parts[3],
              percent: parseInt(parts[4], 10)
            });
          }
        }
      }
      return disks;
    } catch (e) {
      return [];
    }
  }

  async getAllMetrics() {
    const now = Date.now();
    if (this.cache.data && (now - this.cache.timestamp) < this.cache.ttl) {
      return this.cache.data;
    }

    const [cpuTemp, cpuUsage, gpu, memory, disk] = await Promise.all([
      this.getCpuTemp(),
      this.getCpuUsage(),
      this.getGpuInfo(),
      this.getMemoryInfo(),
      this.getDiskInfo()
    ]);

    this.cache.data = {
      cpu: {
        temp: cpuTemp,
        usage: cpuUsage
      },
      gpu,
      memory,
      disk,
      timestamp: now
    };
    this.cache.timestamp = now;

    return this.cache.data;
  }

  getAvailableItems() {
    return [
      { id: 'cpu_temp', name: 'CPU 温度', icon: '🌡️' },
      { id: 'cpu_usage', name: 'CPU 使用率', icon: '💻' },
      { id: 'gpu_temp', name: 'GPU 温度', icon: '🎮' },
      { id: 'gpu_memory', name: 'GPU 显存', icon: '📺' },
      { id: 'gpu_usage', name: 'GPU 使用率', icon: '📊' },
      { id: 'memory', name: '内存', icon: '🧠' },
      { id: 'disk', name: '磁盘', icon: '💾' }
    ];
  }
}

module.exports = SystemMonitor;
