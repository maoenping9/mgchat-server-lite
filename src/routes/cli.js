const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

class CLIRouter {
  constructor(options = {}) {
    this.configPath = options.configPath || path.join(__dirname, '../../config/cli-tools.json');
    this.config = { categories: {} };
    this.history = [];
    this.maxHistory = 100;
    this.loadConfig();
  }

  loadConfig() {
    try {
      if (fs.existsSync(this.configPath)) {
        const raw = fs.readFileSync(this.configPath, 'utf-8');
        this.config = JSON.parse(raw);
      }
    } catch (e) {
      console.error('[CLIRouter] Load config failed:', e.message);
    }
  }

  getTools() {
    const categories = [];
    for (const [catId, cat] of Object.entries(this.config.categories)) {
      categories.push({
        id: catId,
        name: cat.name,
        icon: cat.icon,
        commands: cat.commands.map(cmd => ({
          name: cmd.name,
          description: cmd.description,
          example: cmd.example
        }))
      });
    }
    return categories;
  }

  async executeCommand(command, args = {}) {
    return new Promise((resolve, reject) => {
      const timeout = parseInt(args.timeout) || 30000;
      const cwd = args.cwd || process.cwd();

      let cmdStr = command;
      if (typeof args === 'string') {
        cmdStr = `${command} ${args}`;
      } else if (args._raw) {
        cmdStr = args._raw;
      }

      const proc = spawn('bash', ['-c', cmdStr], {
        cwd,
        timeout,
        env: { ...process.env }
      });

      let stdout = '';
      let stderr = '';

      proc.stdout.on('data', (data) => { stdout += data.toString(); });
      proc.stderr.on('data', (data) => { stderr += data.toString(); });

      proc.on('close', (code) => {
        const entry = {
          command: cmdStr,
          code,
          stdout: stdout.slice(-50000),
          stderr: stderr.slice(-10000),
          timestamp: new Date().toISOString()
        };
        this.history.unshift(entry);
        if (this.history.length > this.maxHistory) {
          this.history.pop();
        }

        resolve({
          success: code === 0,
          exitCode: code,
          stdout: stdout.slice(-50000),
          stderr: stderr.slice(-10000),
          command: cmdStr
        });
      });

      proc.on('error', (err) => {
        reject({
          success: false,
          error: err.message,
          command: cmdStr
        });
      });
    });
  }

  getHistory(limit = 20) {
    return this.history.slice(0, limit);
  }

  clearHistory() {
    this.history = [];
    return true;
  }
}

let cliRouter = null;

function registerCLIRoutes(options) {
  const { server } = options;

  cliRouter = new CLIRouter({
    configPath: path.join(__dirname, '../../config/cli-tools.json')
  });

  return async (req, res, parsedUrl) => {
    const pathname = parsedUrl.pathname;

    if (!pathname.startsWith('/api/cli')) {
      return false;
    }

    const path = pathname.replace('/api/cli', '');
    const method = req.method;

    try {
      if (method === 'GET' && path === '/tools') {
        const tools = cliRouter.getTools();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, tools }));
        return true;
      }

      if (method === 'POST' && path === '/execute') {
        let body = '';
        for await (const chunk of req) {
          body += chunk;
        }

        let params = {};
        try {
          params = JSON.parse(body);
        } catch (e) {
          params = { command: body };
        }

        const { command, args, timeout, cwd } = params;
        if (!command) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'command is required' }));
          return true;
        }

        try {
          const result = await cliRouter.executeCommand(command, { args, timeout, cwd });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(result));
        } catch (error) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(error));
        }
        return true;
      }

      if (method === 'GET' && path === '/history') {
        const limit = parseInt(new URLSearchParams(parsedUrl.search).get('limit') || '20');
        const history = cliRouter.getHistory(limit);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, history }));
        return true;
      }

      if (method === 'POST' && path === '/history/clear') {
        cliRouter.clearHistory();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true }));
        return true;
      }

      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found' }));
      return true;

    } catch (error) {
      console.error('[CLIRoutes] Error:', error);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: error.message }));
      return true;
    }
  };
}

module.exports = { registerCLIRoutes };