const http = require('http');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const PORT = 8016;
const PROXY_ADDRESS = 'http://10.10.1.21:7897';

let gitProxyEnabled = false;
let systemProxyEnabled = false;

function isValidProxyAddress(address) {
  return /^https?:\/\/[\w.-]+:\d+$/.test(address);
}

function isValidBashrcPath(filePath) {
  const home = process.env.HOME;
  if (!home) return false;
  const resolvedPath = path.resolve(filePath);
  const resolvedHome = path.resolve(home);
  const bashrcPath = path.join(resolvedHome, '.bashrc');
  return resolvedPath === bashrcPath;
}

function log(level, message, data = {}) {
  const timestamp = new Date().toISOString();
  console.log(`[${timestamp}] [${level}] ${message}`, Object.keys(data).length ? JSON.stringify(data) : '');
}

function checkGitProxy() {
  return new Promise((resolve) => {
    const child = spawn('git', ['config', '--global', '--get', 'http.proxy']);
    let stdout = '';
    let stderr = '';
    
    child.stdout.on('data', (data) => {
      stdout += data;
    });
    
    child.stderr.on('data', (data) => {
      stderr += data;
    });
    
    child.on('close', (code) => {
      if (code !== 0 || !stdout.trim()) {
        gitProxyEnabled = false;
        resolve(false);
      } else {
        gitProxyEnabled = true;
        resolve(true);
      }
    });
    
    child.on('error', () => {
      gitProxyEnabled = false;
      resolve(false);
    });
  });
}

function checkSystemProxy() {
  return new Promise((resolve) => {
    const child = spawn('sh', ['-c', 'echo "$http_proxy $https_proxy"']);
    let stdout = '';
    
    child.stdout.on('data', (data) => {
      stdout += data;
    });
    
    child.on('close', (code) => {
      if (code !== 0 || !stdout.trim()) {
        systemProxyEnabled = false;
        resolve(false);
      } else {
        systemProxyEnabled = true;
        resolve(true);
      }
    });
    
    child.on('error', () => {
      systemProxyEnabled = false;
      resolve(false);
    });
  });
}

function setGitProxy(enable) {
  return new Promise((resolve, reject) => {
    if (!isValidProxyAddress(PROXY_ADDRESS)) {
      reject(new Error('Invalid proxy address format'));
      return;
    }
    
    let child;
    if (enable) {
      child = spawn('git', ['config', '--global', 'http.proxy', PROXY_ADDRESS]);
    } else {
      child = spawn('git', ['config', '--global', '--unset', 'http.proxy']);
    }
    
    let stderr = '';
    
    child.stderr.on('data', (data) => {
      stderr += data;
    });
    
    child.on('close', (code) => {
      if (code !== 0 && enable) {
        reject(new Error(stderr || `git config exited with code ${code}`));
        return;
      }
      
      const child2 = enable
        ? spawn('git', ['config', '--global', 'https.proxy', PROXY_ADDRESS])
        : spawn('git', ['config', '--global', '--unset', 'https.proxy']);
      
      let stderr2 = '';
      
      child2.stderr.on('data', (data) => {
        stderr2 += data;
      });
      
      child2.on('close', (code2) => {
        if (code2 !== 0 && enable) {
          reject(new Error(stderr2 || `git config exited with code ${code2}`));
        } else {
          gitProxyEnabled = enable;
          resolve(enable);
        }
      });
      
      child2.on('error', (err) => {
        reject(new Error(err.message));
      });
    });
    
    child.on('error', (err) => {
      reject(new Error(err.message));
    });
  });
}

function setSystemProxy(enable) {
  return new Promise((resolve, reject) => {
    if (enable && !isValidProxyAddress(PROXY_ADDRESS)) {
      reject(new Error('Invalid proxy address format'));
      return;
    }
    
    const home = process.env.HOME;
    if (!home) {
      reject(new Error('HOME environment variable is not set'));
      return;
    }
    
    const bashrcPath = path.join(home, '.bashrc');
    
    if (!isValidBashrcPath(bashrcPath)) {
      reject(new Error('Invalid bashrc path'));
      return;
    }
    
    try {
      let bashrcContent = '';
      if (fs.existsSync(bashrcPath)) {
        bashrcContent = fs.readFileSync(bashrcPath, 'utf8');
      }
      
      bashrcContent = bashrcContent
        .replace(/\n?export http_proxy=.*\n?/g, '\n')
        .replace(/\n?export https_proxy=.*\n?/g, '\n')
        .replace(/\n\n+/g, '\n');
      
      if (enable) {
        bashrcContent += `\nexport http_proxy=${PROXY_ADDRESS}\nexport https_proxy=${PROXY_ADDRESS}\n`;
      }
      
      fs.writeFileSync(bashrcPath, bashrcContent, { mode: 0o644 });
      systemProxyEnabled = enable;
      resolve(enable);
    } catch (e) {
      reject(e);
    }
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  
  if (req.method === 'OPTIONS') {
    res.writeHead(200);
    res.end();
    return;
  }
  
  if (url.pathname === '/api/status' && req.method === 'GET') {
    try {
      const [gitStatus, systemStatus] = await Promise.all([
        checkGitProxy(),
        checkSystemProxy()
      ]);
      res.writeHead(200);
      res.end(JSON.stringify({ 
        success: true, 
        git: gitStatus, 
        system: systemStatus,
        proxyAddress: PROXY_ADDRESS
      }));
    } catch (e) {
      res.writeHead(500);
      res.end(JSON.stringify({ success: false, error: e.message }));
    }
    return;
  }
  
  const match = url.pathname.match(/^\/api\/(git|system)\/(on|off)$/);
  if (match && req.method === 'POST') {
    const type = match[1];
    const action = match[2];
    const enable = action === 'on';
    
    try {
      if (type === 'git') {
        await setGitProxy(enable);
        log('INFO', `Git 代理已${enable ? '开启' : '关闭'}`);
        res.writeHead(200);
        res.end(JSON.stringify({ 
          success: true, 
          message: `Git 代理已${enable ? '开启' : '关闭'}`,
          git: enable,
          system: systemProxyEnabled
        }));
      } else if (type === 'system') {
        await setSystemProxy(enable);
        log('INFO', `系统代理已${enable ? '开启' : '关闭'}`);
        res.writeHead(200);
        res.end(JSON.stringify({ 
          success: true, 
          message: `系统代理已${enable ? '开启' : '关闭'} (需要重新打开终端生效)`,
          git: gitProxyEnabled,
          system: enable
        }));
      }
    } catch (e) {
      log('ERROR', `设置${type}代理失败`, { error: e.message });
      res.writeHead(500);
      res.end(JSON.stringify({ success: false, message: e.message }));
    }
    return;
  }
  
  res.writeHead(404);
  res.end(JSON.stringify({ success: false, error: 'Not found' }));
});

server.listen(PORT, () => {
  log('INFO', `代理服务已启动，监听端口 ${PORT}`);
  log('INFO', `代理地址: ${PROXY_ADDRESS}`);
});

process.on('uncaughtException', (err) => {
  log('ERROR', '未捕获的异常', { error: err.message, stack: err.stack });
});

process.on('unhandledRejection', (reason) => {
  log('ERROR', '未处理的 Promise 拒绝', { reason: String(reason) });
});
