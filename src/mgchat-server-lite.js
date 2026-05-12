const http = require('http');
const WebSocket = require('ws');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

require('dotenv').config({ path: path.join(__dirname, '../.env') });

const GroupManagerLite = require('./group-manager-lite');
const AgentStateManager = require('./agent-state-manager-lite');
const { SkillsManager } = require('./skills-manager-lite');
const { PromptTemplateManager } = require('./prompt-template-manager-lite');
const GatewayClient = require('./gateway-client');
const SystemMonitor = require('./system-monitor-lite');
const { OpenVikingClient } = require('./openviking-client');
const { OpenChronicleClient } = require('./openchronicle-client');
const VoiceMessageHandler = require('./voice-message-handler');
const { ragClient } = require('./rag-client-lite');
const { ToolManager } = require('./tool-manager');
const { CronScheduler } = require('./cron-scheduler');
const { AgentRouter } = require('./agent-router');
const { AgentRoster } = require('./agent-roster');
const { BudgetTracker } = require('./budget-tracker');
const { AuditTimeline } = require('./audit-timeline');
const { NotificationCenter } = require('./notification-center');
const { HealthCheck } = require('./health-check');
const { LocalTokenAuth } = require('./local-token-auth');
const { DevicePairingSecurity } = require('./device-pairing-security');
const { ProviderManager } = require('./provider-manager');
const { SecretManager } = require('./secret-manager');
const { registerAllRoutes } = require('./routes');
const { LocalClawHandler } = require('./local-claw-handler');
const ProjectService = require('./project-service');
const TaskBundle = require('./task-bundle');

const THINKING_TAG_REGEX = /<non_chex_output>[\s\S]*?<\/non_chex_output>/g;

function filterThinkingContent(fullText) {
  return fullText.replace(THINKING_TAG_REGEX, '').trim();
}
const TaskCompiler = require('./task-compiler');
const { TodoWriteManager, STATUS: TODO_STATUS } = require('./todo-write-manager');
const { CodeSearchEngine } = require('./code-search-engine');
const { SubagentExecutor } = require('./subagent-executor');
const { WebSearchProvider } = require('./web-search-provider');
const MiroThinkerSearchProvider = require('./mirothinker-search-provider');
const QCCProvider = require('./qcc-provider');
const { CapabilityRegistry } = require('./capability-registry');
const { MCPConfigManager, MCPServiceManager } = require('./mcp');
const { HermesProxy } = require('./hermes-proxy');

class AsyncLock {
  constructor() {
    this._locked = false;
    this._queue = [];
  }
  
  async acquire() {
    if (!this._locked) {
      this._locked = true;
      return () => this.release();
    }
    return new Promise(resolve => {
      this._queue.push(resolve);
    });
  }
  
  release() {
    const next = this._queue.shift();
    if (next) {
      next(() => this.release());
    } else {
      this._locked = false;
    }
  }
}

const PORT = 8015;
const HOST = process.env.HOST || '0.0.0.0';
let DATA_PATH = process.env.DATA_PATH || '/mnt/mep/mgchat/storage-lite';
const CONFIG_PATH = path.join(__dirname, 'claw-config-lite.js');
const HEARTBEAT_INTERVAL = 30000;
const MAX_UPLOAD_SIZE = parseInt(process.env.MAX_UPLOAD_SIZE) || 10 * 1024 * 1024;

const DataSource = {
  VIKING: 'VIKING',
  LOCAL_FILE: 'LOCAL_FILE',
  MEMORY: 'MEMORY'
}; // 10MB default

let isShuttingDown = false;
const SHUTDOWN_TIMEOUT = 30000;

const ALLOWED_ORIGINS = process.env.ALLOWED_ORIGINS 
  ? process.env.ALLOWED_ORIGINS.split(',').map(o => o.trim())
  : ['*'];

function getCorsOrigin(req) {
  const origin = req.headers.origin;
  if (ALLOWED_ORIGINS.includes('*')) {
    return '*';
  }
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    return origin;
  }
  return '*';
}

const pendingAiResponses = new Map();
const agentProcessingStates = new Map();
const EventEmitter = require('events');
const eventBus = new EventEmitter();
const pendingResponseLock = new AsyncLock();
eventBus.setMaxListeners(100);

function setAgentProcessing(clawId, agentId, isProcessing, task = null) {
  const key = `${clawId}:${agentId}`;
  if (isProcessing) {
    agentProcessingStates.set(key, { startTime: Date.now(), task });
    agentStateManager.updateStatus(agentId, clawId, 'working', task);
  } else {
    agentProcessingStates.delete(key);
    agentStateManager.updateStatus(agentId, clawId, 'idle');
  }
  broadcastAgentStatus();
}

function broadcastAgentStatus() {
  const statusData = {
    type: 'agent_status_update',
    agents: {}
  };
  
  for (const [key, state] of agentStateManager.states) {
    statusData.agents[key] = state;
  }
  
  for (const [key, info] of agentProcessingStates) {
    if (!statusData.agents[key]) {
      statusData.agents[key] = { status: 'working' };
    }
    statusData.agents[key].status = 'working';
    statusData.agents[key].duration = Date.now() - info.startTime;
  }
  
  broadcastToAll(statusData);
}

const PID_FILE = '/tmp/mgchat-server-lite.pid';

function acquireSingletonLock() {
  try {
    if (fs.existsSync(PID_FILE)) {
      const existingPid = parseInt(fs.readFileSync(PID_FILE, 'utf8').trim(), 10);
      try {
        process.kill(existingPid, 0);
        console.error(`服务器已在运行 (PID: ${existingPid})`);
        console.error(`如需重启，请先执行: kill ${existingPid}`);
        process.exit(1);
      } catch (e) {
        console.log(`清理僵尸 PID 文件 (PID: ${existingPid} 已不存在)`);
        fs.unlinkSync(PID_FILE);
      }
    }
    fs.writeFileSync(PID_FILE, process.pid.toString());
    console.log(`[单例锁] PID 文件已创建: ${PID_FILE} (${process.pid})`);
  } catch (error) {
    console.error(`[单例锁] 无法创建 PID 文件: ${error.message}`);
  }
}

function releaseSingletonLock() {
  try {
    if (fs.existsSync(PID_FILE)) {
      fs.unlinkSync(PID_FILE);
      console.log(`[单例锁] PID 文件已清理`);
    }
  } catch (error) {
    console.error(`[单例锁] 清理 PID 文件失败: ${error.message}`);
  }
}

acquireSingletonLock();

let proxyServerProcess = null;

function startProxyServer() {
  const proxyScriptPath = path.join(__dirname, 'server-proxy-lite.js');
  if (!fs.existsSync(proxyScriptPath)) {
    console.log('[WARN] 代理服务脚本不存在，跳过启动');
    return;
  }
  
  proxyServerProcess = spawn(process.execPath, [proxyScriptPath], {
    detached: false,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  
  proxyServerProcess.stdout.on('data', (data) => {
    console.log(`[ProxyServer] ${data.toString().trim()}`);
  });
  
  proxyServerProcess.stderr.on('data', (data) => {
    console.error(`[ProxyServer ERROR] ${data.toString().trim()}`);
  });
  
  proxyServerProcess.on('exit', (code, signal) => {
    console.log(`[WARN] 代理服务已退出 code=${code} signal=${signal}`);
    proxyServerProcess = null;
  });
  
  console.log(`[INFO] 代理服务已启动 pid=${proxyServerProcess.pid}`);
}

async function gracefulShutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  
  log('INFO', `[Shutdown] 收到 ${signal} 信号，开始优雅关闭...`);
  
  server.close(() => {
    log('INFO', '[Shutdown] HTTP server closed');
  });
  
  wss.close(() => {
    log('INFO', '[Shutdown] WebSocket server closed');
  });
  
  for (const [id, client] of gatewayClients) {
    try {
      client.stop();
      log('INFO', `[Shutdown] Gateway client ${id} stopped`);
    } catch (e) {
      log('ERROR', `[Shutdown] Gateway client ${id} stop error: ${e.message}`);
    }
  }
  
  const startTime = Date.now();
  while (agentProcessingStates.size > 0 && Date.now() - startTime < SHUTDOWN_TIMEOUT) {
    log('INFO', `[Shutdown] 等待 ${agentProcessingStates.size} 个正在处理的操作...`);
    await new Promise(r => setTimeout(r, 1000));
  }
  
  stopProxyServer();
  
  if (mcpServiceManager) {
    try {
      await mcpServiceManager.shutdown();
      log('INFO', '[Shutdown] MCP服务已关闭');
    } catch (e) {
      log('ERROR', `[Shutdown] MCP服务关闭错误: ${e.message}`);
    }
  }
  
  releaseSingletonLock();
  
  if (heartbeatInterval) {
    clearInterval(heartbeatInterval);
  }
  
  log('INFO', '[Shutdown] 优雅关闭完成');
  process.exit(0);
}

function stopProxyServer() {
  if (proxyServerProcess) {
    console.log(`[INFO] 正在停止代理服务 pid=${proxyServerProcess.pid}`);
    proxyServerProcess.kill('SIGTERM');
    proxyServerProcess = null;
  }
}

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('exit', () => { releaseSingletonLock(); });

const LOG_LEVELS = { DEBUG: 0, INFO: 1, WARN: 2, ERROR: 3 };
const CURRENT_LOG_LEVEL = LOG_LEVELS[process.env.LOG_LEVEL?.toUpperCase()] ?? LOG_LEVELS.INFO;

function log(level, message, meta = {}) {
  const levelValue = LOG_LEVELS[level.toUpperCase()] ?? LOG_LEVELS.INFO;
  if (levelValue < CURRENT_LOG_LEVEL) return;
  const timestamp = new Date().toISOString();
  const metaStr = Object.keys(meta).length > 0 ? ' ' + JSON.stringify(meta) : '';
  console.log(`[${timestamp}] [${level.toUpperCase()}] ${message}${metaStr}`);
}

class LRUCache {
  constructor(maxSize = 1000) {
    this.maxSize = maxSize;
    this.cache = new Map();
  }
  get(key) {
    const value = this.cache.get(key);
    if (value !== undefined) {
      this.cache.delete(key);
      this.cache.set(key, value);
    }
    return value;
  }
  set(key, value) {
    if (this.cache.has(key)) {
      this.cache.delete(key);
    } else if (this.cache.size >= this.maxSize) {
      const firstKey = this.cache.keys().next().value;
      this.cache.delete(firstKey);
    }
    this.cache.set(key, value);
  }
  has(key) { return this.cache.has(key); }
  delete(key) { return this.cache.delete(key); }
  get size() { return this.cache.size; }
}

function isValidPathComponent(component) {
  if (!component || typeof component !== 'string') return false;
  if (component.includes('..') || component.includes('/') || component.includes('\\')) return false;
  return /^[a-zA-Z0-9_-]+$/.test(component);
}

function loadConfig() {
  if (!fs.existsSync(CONFIG_PATH)) {
    log('INFO', '配置文件不存在，使用默认配置');
    return { CLAW_SERVERS: getDefaultConfig(), LLM_PROVIDERS: [] };
  }
  try {
    delete require.cache[require.resolve(CONFIG_PATH)];
    const config = require(CONFIG_PATH);
    const servers = config.CLAW_SERVERS || [];
    const providers = config.LLM_PROVIDERS || [];
    log('INFO', '已加载外部 Claw 配置', { count: servers.length, providers: providers.length });
    return { CLAW_SERVERS: servers, LLM_PROVIDERS: providers };
  } catch (err) {
    log('ERROR', '加载外部配置失败，使用默认配置', { error: err.message });
    return { CLAW_SERVERS: getDefaultConfig(), LLM_PROVIDERS: [] };
  }
}

function getDefaultConfig() {
  return [
    {
      id: 'local-agent',
      name: '本地智能体',
      type: 'mock',
      enabled: true,
      defaultAgent: 'main',
      agents: [{ id: 'main', name: '助手', enabled: true, icon: '🤖' }]
    }
  ];
}

let CLAW_SERVERS = loadConfig().CLAW_SERVERS || [];
let LLM_PROVIDERS = loadConfig().LLM_PROVIDERS || [];
const gatewayClients = new Map();

function initGatewayClients() {
  gatewayClients.clear();
  
  for (const claw of CLAW_SERVERS) {
    if (!claw.enabled || claw.type !== 'gateway' || !claw.gatewayUrl) {
      continue;
    }

    const client = new GatewayClient({
      url: claw.gatewayUrl,
      token: claw.token || '',
      password: claw.password || '',
      deviceId: claw.deviceId || null,
      deviceKeyPair: claw.deviceKeyPair || null,
      clientName: claw.deviceId || `mgchat-${claw.id}`,
      clientVersion: '1.0.0',
      role: 'operator',
      scopes: ['operator.admin', 'operator.write'],
      dataPath: DATA_PATH,
      onHelloOk: (hello) => {
        log('INFO', `Gateway 客户端 ${claw.name} 连接成功`, { protocol: hello.protocol, server: hello.server?.version });
        claw.connected = true;
        claw.status = 'online';
        broadcastStatus();
      },
      onEvent: (evt) => {
        handleGatewayEvent(claw.id, evt);
      },
      onConnect: () => {
        log('INFO', `Gateway 客户端 ${claw.name} 已认证`);
        claw.connected = true;
        claw.status = 'online';
        broadcastStatus();
      },
      onDisconnect: (code, reason) => {
        log('WARN', `Gateway 客户端 ${claw.name} 断开连接`, { code, reason });
        claw.connected = false;
        claw.status = 'offline';
        broadcastStatus();
      },
      onError: (error) => {
        log('ERROR', `Gateway 客户端 ${claw.name} 错误`, { error: error.message });
      }
    });

    client.start();
    gatewayClients.set(claw.id, client);
    log('INFO', `正在连接 Gateway: ${claw.name} (${claw.gatewayUrl})`);
  }
}

let localClawHandler = null;

function initLocalClawHandler() {
  const lm2clawConfig = CLAW_SERVERS.find(c => c.id === 'lm2claw');
  if (!lm2clawConfig || !lm2clawConfig.enabled) {
    log('INFO', 'lm2claw 未启用或未配置');
    return;
  }
  
  const configWithProviders = {
    ...lm2clawConfig,
    llmProviders: LLM_PROVIDERS
  };
  
  localClawHandler = new LocalClawHandler(
    configWithProviders,
    skillsManager,
    global.openViking,
    ragClient,
    LLM_PROVIDERS
  );
  
  log('INFO', `本地 Claw 处理器已初始化，${lm2clawConfig.agents?.length || 0} 个智能体`);
  
  lm2clawConfig.connected = true;
  lm2clawConfig.status = 'online';
  broadcastStatus();
}



async function handleGatewayEvent(clawId, evt) {
  if (evt.event === 'health') {
    const payload = evt.payload;
    if (payload && payload.agents) {
      const claw = CLAW_SERVERS.find(c => c.id === clawId);
      if (claw) {
        log('DEBUG', `[Gateway] health 事件 agents: ${JSON.stringify(payload.agents)}`);
        claw.defaultAgent = payload.defaultAgentId || 'main';
        const localAgents = claw.agents || [];
        claw.gatewayAgents = payload.agents.map(gwAgent => {
          const gwId = gwAgent.agentId || gwAgent.id;
          const localAgent = localAgents.find(a => a.id === gwId);
          return {
            id: gwId,
            name: localAgent?.name || gwAgent.displayName || gwAgent.name || gwId,
            icon: localAgent?.icon || gwAgent.icon || '🤖',
            status: gwAgent.status || 'idle',
            enabled: localAgent?.enabled !== false
          };
        });
        log('INFO', `[Gateway] ${clawId} agents 更新: ${JSON.stringify(claw.gatewayAgents.map(a => a.id))}`);
      }
    }
    return;
  }
  
  if (evt.event === 'tick') {
    return;
  }

  // === Claw 技能安装请求处理 ===
  if (evt.event === 'skill_install_request') {
    const payload = evt.payload;
    log('INFO', `[Gateway] 收到技能安装请求: ${JSON.stringify(payload)}`);
    
    const { slug, agentId } = payload;
    
    skillsManager.installSkill(slug).then(async (result) => {
      if (result.success) {
        await skillsManager._loadInstalledSkill(slug);
        skillsManager.addSkillBinding(clawId, agentId, slug);
        
        const client = gatewayClients.get(clawId);
        if (client) {
          client.request('skill_install_result', {
            slug,
            agentId,
            success: true,
            message: '技能安装成功并已绑定'
          });
        }
        
        broadcastToAll({
          type: 'skill_install_notify',
          clawId,
          agentId,
          slug,
          status: 'installed'
        });
        
        log('INFO', `[Gateway] 技能安装成功: ${slug} -> ${clawId}/${agentId}`);
      } else {
        const client = gatewayClients.get(clawId);
        if (client) {
          client.request('skill_install_result', {
            slug,
            agentId,
            success: false,
            error: result.error || '安装失败'
          });
        }
        log('ERROR', `[Gateway] 技能安装失败: ${slug} - ${result.error}`);
      }
    });
    return;
  }
  // === Claw 技能安装请求处理结束 ===

  if (evt.event === 'agent') {
    const payload = evt.payload;
    log('INFO', `[Gateway] agent 事件: runId=${payload.runId}, stream=${payload.stream}`);
    log('INFO', `[Gateway] pendingAiResponses type: ${typeof pendingAiResponses}, isMap: ${pendingAiResponses instanceof Map}, size: ${pendingAiResponses?.size}`);
    log('INFO', `[Gateway] pendingMap keys: ${JSON.stringify(Array.from(pendingAiResponses.keys()))}`);
    if (payload && payload.runId) {
      let pending = null;
      const release = await pendingResponseLock.acquire();
      try {
        pending = pendingAiResponses.get(payload.runId);
        if (!pending && payload.idempotencyKey) {
          pending = pendingAiResponses.get(payload.idempotencyKey);
          if (pending) {
            pendingAiResponses.set(payload.runId, pending);
            pendingAiResponses.delete(payload.idempotencyKey);
            log('DEBUG', `[Gateway] runId 映射(事件): ${payload.idempotencyKey} -> ${payload.runId}`);
          }
        }
        
        if (!pending) {
          for (const [key, data] of pendingAiResponses.entries()) {
            if (key.startsWith('s4j') || payload.runId.includes(key.substring(0, 8))) {
              pending = data;
              pendingAiResponses.set(payload.runId, data);
              pendingAiResponses.delete(key);
              log('DEBUG', `[Gateway] runId 映射(遍历): ${key} -> ${payload.runId}`);
              break;
            }
          }
        }
      } finally {
        release();
      }
      
      if (pending) {
        const stream = payload.stream;
        if (stream === 'content') {
          const text = payload.data?.text || '';
          if (text && pending.onChunk) {
            pending.onChunk(text);
          }
        }
        
        if (stream === 'assistant') {
            const text = payload.data?.text || '';
            const prevLen = pending.assistantLen || 0;
            if (text.length > prevLen) {
              pending.assistantLen = text.length;
              
              const filteredText = filterThinkingContent(text);
              const prevFilteredLen = pending.filteredLen || 0;
              
              if (filteredText.length > prevFilteredLen) {
                const delta = filteredText.substring(prevFilteredLen);
                pending.filteredLen = filteredText.length;
                if (pending.onChunk) {
                  pending.onChunk(delta);
                }
              }
            }
          }
        
        if (stream === 'lifecycle') {
          const phase = payload.data?.phase;
          log('INFO', `[Gateway] lifecycle phase: ${phase}`);
          if (phase === 'end') {
            if (pending.onEnd) {
              pending.onEnd({ success: true });
            }
            const release2 = await pendingResponseLock.acquire();
            try {
              pendingAiResponses.delete(payload.runId);
            } finally {
              release2();
            }
          }
          if (phase === 'error') {
            const errorMsg = payload.data?.error || 'Unknown error';
            if (pending.onEnd) {
              pending.onEnd({ error: errorMsg });
            }
            const release2 = await pendingResponseLock.acquire();
            try {
              pendingAiResponses.delete(payload.runId);
            } finally {
              release2();
            }
          }
        }
        
        if (stream === 'error') {
          const errorMsg = payload.data?.error || payload.error || 'Unknown error';
          log('ERROR', `[Gateway] stream=error received for runId=${payload.runId}, error: ${errorMsg}`);
          if (pending.onEnd) {
            pending.onEnd({ error: errorMsg });
          }
          const release2 = await pendingResponseLock.acquire();
          try {
            pendingAiResponses.delete(payload.runId);
          } finally {
            release2();
          }
        }
      } else {
        log('WARN', `[Gateway] 未找到 pending 响应: ${payload.runId}`);
      }
    }
  }
  
  if (evt.event === 'chat') {
    const payload = evt.payload;
    if (payload && payload.runId) {
      const release = await pendingResponseLock.acquire();
      let pending = null;
      try {
        pending = pendingAiResponses.get(payload.runId);
        if (pending) {
          if (payload.state === 'error') {
            if (pending.onEnd) {
              pending.onEnd({ error: payload.errorMessage || 'LLM request failed' });
            }
            pendingAiResponses.delete(payload.runId);
          } else if (payload.state === 'delta' || payload.state === 'final') {
            const message = payload.message;
            if (message && message.content) {
              let text = '';
              if (typeof message.content === 'string') {
                text = message.content;
              } else if (Array.isArray(message.content)) {
                for (const item of message.content) {
                  if (typeof item === 'string') {
                    text += item;
                  } else if (item && item.type === 'text' && item.text) {
                    text += item.text;
                  }
                }
              }
              if (text) {
                const filteredText = filterThinkingContent(text);
                const prevLen = pending.filteredLen || 0;
                if (filteredText.length > prevLen) {
                  const delta = filteredText.substring(prevLen);
                  pending.filteredLen = filteredText.length;
                  if (pending.onChunk) {
                    pending.onChunk(delta);
                  }
                }
              }
            }
            if (payload.state === 'final') {
              if (pending.onEnd) {
                pending.onEnd({ success: true });
              }
              pendingAiResponses.delete(payload.runId);
            }
          }
        }
      } finally {
        release();
      }
    }
  }
}

function getGatewayClient(clawId) {
  return gatewayClients.get(clawId);
}

async function callGatewayAgent(clawId, agentId, message, sessionId, history, onChunk, onEnd, memoryContext = null, ws = null, key = null) {
  const client = gatewayClients.get(clawId);
  if (!client) {
    throw new Error(`Gateway 客户端 ${clawId} 未找到`);
  }

  const idempotencyKey = Math.random().toString(36).substring(2, 15) + Date.now().toString(36);
  
  const pendingData = { onChunk, onEnd, assistantLen: 0 };
  const release = await pendingResponseLock.acquire();
  try {
    pendingAiResponses.set(idempotencyKey, pendingData);
  } finally {
    release();
  }
  log('INFO', `[Gateway] 设置 pending: ${idempotencyKey}, size=${pendingAiResponses.size}, has=${pendingAiResponses.has(idempotencyKey)}`);

  // === 技能注入 ===
  const skillPrompt = skillsManager.buildSkillInjectionPrompt(clawId, agentId);
  let enhancedMessage = message;
  if (skillPrompt) {
    enhancedMessage = skillPrompt + '\n\n用户消息：' + message;
    log('INFO', `[SkillInjection] 注入技能到 ${clawId}/${agentId}`);
  }
  // === 技能注入结束 ===

  const requestData = {
    idempotencyKey,
    message: enhancedMessage,
    agentId: agentId,
    sessionId: sessionId
  };
  
  if (memoryContext) {
    requestData.memory = {
      l0: memoryContext.l0,
      l1: memoryContext.l1,
      l2: memoryContext.l2
    };
    log('DEBUG', `[Gateway] 传递VK记忆上下文`, { 
      l0Count: memoryContext.l0?.messages?.length || 0,
      l1Summary: memoryContext.l1?.summary?.substring(0, 50),
      l2Count: memoryContext.l2?.knowledge?.length || 0
    });
  }
  
  client.request('agent', requestData).then(async (result) => {
    if (result && result.runId && result.runId !== idempotencyKey) {
      const release = await pendingResponseLock.acquire();
      try {
        const data = pendingAiResponses.get(idempotencyKey);
        if (data) {
          pendingAiResponses.set(result.runId, data);
          pendingAiResponses.delete(idempotencyKey);
          log('INFO', `[Gateway] runId 映射: ${idempotencyKey} -> ${result.runId}`);
        } else {
          log('WARN', `[Gateway] idempotencyKey ${idempotencyKey} 已被删除`);
        }
      } finally {
        release();
      }
    } else if (result && result.runId) {
      log('INFO', `[Gateway] runId === idempotencyKey: ${idempotencyKey}, 无需迁移`);
    }
  }).catch(async (err) => {
    log('ERROR', `Gateway 调用失败: ${err.message}`);
    const release = await pendingResponseLock.acquire();
    try {
      pendingAiResponses.delete(idempotencyKey);
    } finally {
      release();
    }
    if (onEnd) {
      onEnd({ error: err.message });
    }
  });
}

const chatHistories = new LRUCache(1000);
const groupManager = new GroupManagerLite(DATA_PATH);
const agentStateManager = new AgentStateManager(DATA_PATH);
const skillsManager = new SkillsManager();
const promptTemplateManager = new PromptTemplateManager();
const systemMonitor = new SystemMonitor();
const todoWriteManager = new TodoWriteManager(agentStateManager);

const toolManager = new ToolManager({
  skillsManager,
  ragClient,
  llmProviders: LLM_PROVIDERS
});

const codeSearchEngine = new CodeSearchEngine({
  rootPath: process.env.CODE_SEARCH_ROOT || '/mnt/mep/mgchat',
  maxFileSize: parseInt(process.env.CODE_SEARCH_MAX_FILE_SIZE) || 1024 * 1024,
  maxResults: parseInt(process.env.CODE_SEARCH_MAX_RESULTS) || 50
});

const subagentExecutor = new SubagentExecutor({
  agentStateManager,
  skillsManager,
  toolManager,
  maxConcurrent: parseInt(process.env.SUBAGENT_MAX_CONCURRENT) || 3,
  taskTimeout: parseInt(process.env.SUBAGENT_TIMEOUT) || 60000
});

const webSearchProvider = new WebSearchProvider({
  searxngUrl: process.env.SEARXNG_URL || 'http://localhost:8888',
  timeout: parseInt(process.env.WEB_SEARCH_TIMEOUT) || 10000,
  maxResults: parseInt(process.env.WEB_SEARCH_MAX_RESULTS) || 10
});

const miroThinkerProvider = new MiroThinkerSearchProvider({
  apiUrl: process.env.MIROTHINKER_API_URL || 'http://localhost:8017',
  timeout: parseInt(process.env.MIROTHINKER_TIMEOUT) || 300000
});

const qccProvider = new QCCProvider({
  apiUrl: process.env.QCC_API_URL || 'http://localhost:8020',
  timeout: parseInt(process.env.QCC_TIMEOUT) || 120000
});

const capabilityRegistry = new CapabilityRegistry();

toolManager.codeSearchEngine = codeSearchEngine;

const cronScheduler = new CronScheduler({
  store: agentStateManager?.store || null,
  eventBus: eventBus
});

if (agentStateManager?.store) {
  cronScheduler.loadFromStore();
}

const agentRouter = new AgentRouter(skillsManager);

const agentRoster = new AgentRoster();
const auditTimeline = new AuditTimeline({ maxEvents: 10000 });
const notificationCenter = new NotificationCenter({ maxNotifications: 1000 });
const healthCheck = new HealthCheck({ intervalMs: 30000 });
const localTokenAuth = new LocalTokenAuth({ tokenTTL: 86400000 });
const devicePairingSecurity = new DevicePairingSecurity({ codeTTL: 60000 });
const providerManager = new ProviderManager();
const secretManager = new SecretManager();
const budgetTracker = new BudgetTracker({
  onAlert: (alert) => {
    notificationCenter.notify({
      type: 'budget_alert',
      title: '预算警告',
      message: `${alert.key} 已使用 ${(alert.threshold * 100).toFixed(0)}% 预算`,
      level: alert.threshold >= 0.95 ? 'error' : 'warning',
      data: alert
    });
  }
});

notificationCenter.setWsBroadcast((data) => {
  broadcastToAll(data);
});

const mcpConfigManager = new MCPConfigManager({
  configPath: path.join(__dirname, '../config/mcp-servers.json'),
  logCallback: log
});

const mcpServiceManager = new MCPServiceManager({
  configManager: mcpConfigManager,
  logCallback: log,
  autoRestart: true
});

const hermesProxy = new HermesProxy({
  url: process.env.HERMES_API_URL || 'http://localhost:8642/v1',
  apiKey: process.env.HERMES_API_KEY || '521321',
  model: process.env.HERMES_MODEL || ''
});

setInterval(async () => {
  const online = await hermesProxy.healthCheck();
  const hermesClaw = CLAW_SERVERS.find(c => c.type === 'hermes');
  if (hermesClaw) {
    hermesClaw.connected = online;
    hermesClaw.status = online ? 'online' : 'offline';
  }
  if (online) {
    log('INFO', `[Hermes] 状态: 在线 - ${hermesProxy.baseUrl.replace(/\/v1$/, '')}`);
  } else {
    log('WARN', `[Hermes] 状态: 离线`);
  }
  broadcastStatus();
}, 30000);

mcpServiceManager.initialize().then(() => {
  log('INFO', '[MCP] MCP服务管理器初始化完成');
  
  const mcpTools = mcpServiceManager.getAllTools();
  if (mcpTools.length > 0) {
    log('INFO', `[MCP] 已加载 ${mcpTools.length} 个MCP工具`);
    mcpTools.forEach(tool => {
      toolManager.registerMCPTool(tool.serverName, tool.toolName, {
        description: tool.description,
        inputSchema: tool.inputSchema,
        execute: async (args) => {
          return await mcpServiceManager.executeTool(tool.serverName, tool.toolName, args);
        }
      });
    });
  }
}).catch(err => {
  log('ERROR', `[MCP] MCP服务管理器初始化失败: ${err.message}`);
});

healthCheck.register('gateway', async () => {
  const clients = Array.from(gatewayClients.values());
  const connected = clients.filter(c => c.authenticated).length;
  return { connected, total: clients.length };
}, { critical: true, description: 'Gateway 连接状态' });

healthCheck.register('memory', async () => {
  const used = process.memoryUsage();
  return {
    heapUsed: Math.round(used.heapUsed / 1024 / 1024),
    heapTotal: Math.round(used.heapTotal / 1024 / 1024),
    rss: Math.round(used.rss / 1024 / 1024)
  };
}, { critical: false, description: '内存使用' });

healthCheck.register('websocket', async () => {
  return {
    clients: wss ? wss.clients.size : 0,
    uptime: Math.round(process.uptime())
  };
}, { critical: false, description: 'WebSocket 客户端' });

healthCheck.register('agents', async () => {
  const stats = agentRoster.getStats();
  return stats;
}, { critical: false, description: 'Agent 状态' });

healthCheck.startPeriodic();

setInterval(() => {
  budgetTracker.cleanupOldData();
  localTokenAuth.cleanup();
  notificationCenter.cleanup();
}, 3600000);

toolManager.registerTool({
  id: 'git-status',
  name: 'Git 状态',
  type: 'cli',
  description: '获取 Git 仓库状态',
  keywords: ['git', '状态', 'status'],
  command: 'git status --porcelain'
});

toolManager.registerTool({
  id: 'git-log',
  name: 'Git 日志',
  type: 'cli',
  description: '查看 Git 提交日志',
  keywords: ['git', '日志', 'log', '提交'],
  command: 'git log --oneline -10'
});

toolManager.registerTool({
  id: 'npm-list',
  name: 'NPM 包列表',
  type: 'cli',
  description: '列出已安装的 NPM 包',
  keywords: ['npm', '包', 'package', '依赖'],
  command: 'npm list --depth=0'
});

const PROMPT_OPTIMIZER_URL = process.env.PROMPT_OPTIMIZER_URL || 'http://localhost:3898';

async function enhancePromptWithTemplate(input, clawId, agentId) {
  const templates = promptTemplateManager.getTemplates();
  
  for (const template of templates) {
    if (template.enabled !== false && template.keywords) {
      const keywords = Array.isArray(template.keywords) 
        ? template.keywords.map(k => k.toLowerCase())
        : template.keywords.split(',').map(k => k.trim().toLowerCase());
      const inputLower = input.toLowerCase();
      
      for (const keyword of keywords) {
        if (inputLower.includes(keyword)) {
          log('INFO', `[PromptEnhance] Matched template: ${template.name}`);
          
          let enhanced = template.template || template.enhancedPrompt || template.content || '';
          
          if (enhanced) {
            enhanced = enhanced.replace(/\{\{input\}\}/gi, input);
            enhanced = enhanced.replace(/\{\{keyword\}\}/gi, keyword);
            
            if (!enhanced.includes(input) && !enhanced.includes('{{input}}')) {
              enhanced = enhanced + '\n\n' + input;
            }
            
            return enhanced;
          }
        }
      }
    }
  }
  
  if (input.length >= 20) {
    try {
      const response = await fetch(`${PROMPT_OPTIMIZER_URL}/api/optimize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: input })
      });
      
      if (response.ok) {
        const data = await response.json();
        if (data.optimized) {
          log('INFO', `[PromptEnhance] Optimized via prompt-optimizer`);
          return data.optimized;
        }
      }
    } catch (error) {
      log('WARN', `[PromptEnhance] prompt-optimizer not available: ${error.message}`);
    }
  }
  
  return enhanceLocally(input);
}

function enhanceLocally(input) {
  const enhancements = [
    { pattern: /天气/i, prefix: '请查询', suffix: '情况，包括温度、湿度、风力等详细信息' },
    { pattern: /^(写|帮我写|请写).*(代码|程序|脚本)/i, prefix: '', suffix: '，要求：1. 代码清晰可读 2. 包含必要注释 3. 遵循最佳实践 4. 提供使用示例' },
    { pattern: /^(翻译|帮我翻译)/i, prefix: '请翻译以下内容，要求：1. 准确传达原意 2. 符合目标语言习惯 3. 保持原文风格\n\n', suffix: '' },
    { pattern: /^(解释|说明|什么是)/i, prefix: '请详细解释以下概念，要求：1. 简明易懂 2. 举例说明 3. 提供实际应用场景\n\n', suffix: '' },
    { pattern: /^(分析|帮我分析)/i, prefix: '请深入分析以下内容，要求：1. 多角度分析 2. 提供数据支持 3. 给出结论和建议\n\n', suffix: '' },
    { pattern: /^(总结|帮我总结|概括)/i, prefix: '请总结以下内容，要求：1. 提取核心要点 2. 条理清晰 3. 简洁明了\n\n', suffix: '' }
  ];
  
  for (const { pattern, prefix, suffix } of enhancements) {
    if (pattern.test(input)) {
      return prefix + input + suffix;
    }
  }
  
  if (input.length < 50 && !input.includes('请') && !input.includes('？')) {
    return `请${input}`;
  }
  
  return input;
}

class ClientManager {
  constructor() {
    this.clients = new Map();
    this.browserClients = new Set();
    this.uniAiMap = new Map();
  }

  addClient(ws, info = {}) {
    const clientId = 'client-' + Date.now() + '-' + Math.random().toString(36).substr(2, 9);
    const client = {
      id: clientId,
      ws,
      isBrowserClient: info.isBrowserClient || false,
      isUniAiClient: info.isUniAiClient || false,
      userId: info.userId || null,
      userAgent: info.userAgent || null,
      connectedAt: new Date().toISOString(),
      lastActivity: Date.now()
    };
    this.clients.set(clientId, client);
    if (client.isBrowserClient) {
      this.browserClients.add(clientId);
    }
    log('INFO', `客户端连接: ${clientId}`, { isBrowser: client.isBrowserClient, isUniAi: client.isUniAiClient });
    return clientId;
  }

  removeClient(clientId) {
    const client = this.clients.get(clientId);
    if (client) {
      this.browserClients.delete(clientId);
      this.clients.delete(clientId);
      if (client.uniAiClawId) {
        this.uniAiMap.delete(client.uniAiClawId);
      }
      log('INFO', `客户端断开: ${clientId}`);
    }
  }

  getClient(clientId) {
    return this.clients.get(clientId);
  }

  registerUniAiClient(clawId, clientId) {
    this.uniAiMap.set(clawId, clientId);
    const client = this.clients.get(clientId);
    if (client) {
      client.uniAiClawId = clawId;
      client.isUniAiClient = true;
    }
    log('INFO', `Uni-Ai 客户端注册: ${clawId} -> ${clientId}`);
  }

  getUniAiClientId(clawId) {
    return this.uniAiMap.get(clawId);
  }

  broadcast(message, filter = null) {
    const data = JSON.stringify(message);
    let sent = 0;
    this.clients.forEach((client, clientId) => {
      if (filter && !filter(client)) return;
      if (client.ws && client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(data);
        sent++;
      }
    });
    return sent;
  }

  getStats() {
    return {
      total: this.clients.size,
      browsers: this.browserClients.size,
      uniAi: this.uniAiMap.size
    };
  }
}

const clientManager = new ClientManager();

function broadcastToAll(message) {
  clientManager.broadcast(message);
}

function broadcastToGroup(groupId, message) {
  clientManager.broadcast({ ...message, groupId }, (client) => client.isBrowserClient);
}

async function saveMessage(clawId, agentId, role, content, chatId = 'default') {
  const sessionId = chatId === 'default' 
    ? `default-${clawId}-${agentId}`
    : chatId;
  
  const viking = global.openViking;
  if (viking && chatId) {
    try {
      const agentPath = viking.getAgentPath(agentId, clawId);
      await viking.l0.save(agentPath, sessionId, { message: { role, content } });
      log('DEBUG', `消息已保存到VK`, { clawId, agentId, sessionId, role });
    } catch (err) {
      log('WARN', `VK保存失败，使用本地存储`, { error: err.message });
      saveToLocalStorage(clawId, agentId, role, content, chatId);
    }
  } else {
    saveToLocalStorage(clawId, agentId, role, content, chatId);
  }
}

function saveToLocalStorage(clawId, agentId, role, content, chatId = 'default') {
  const key = `${clawId}:${agentId}:${chatId}`;
  let history = chatHistories.get(key);
  if (!history) {
    history = [];
    chatHistories.set(key, history);
  }
  const message = {
    role,
    chatId,
    content: content,
    timestamp: Date.now()
  };
  history.push(message);
  if (history.length > 100) {
    history.shift();
  }
  try {
    const chatData = groupManager.loadPrivateHistory(clawId, agentId, chatId);
    chatData.messages = chatData.messages || [];
    chatData.messages.push({ role, content, timestamp: message.timestamp });
    chatData.metadata = chatData.metadata || { clawId, agentId, createdAt: message.timestamp };
    chatData.metadata.updatedAt = message.timestamp;
    groupManager.savePrivateHistory(clawId, agentId, chatId, chatData);
  } catch (err) {
    log('ERROR', `本地持久化保存失败: ${err.message}`);
  }
}

async function getHistory(clawId, agentId, chatId = 'default', limit = 20) {
  const viking = global.openViking;
  const sessionId = chatId === 'default' 
    ? `default-${clawId}-${agentId}`
    : chatId;
  
  log('DEBUG', `getHistory: clawId=${clawId}, agentId=${agentId}, chatId=${chatId}, sessionId=${sessionId}`);
  
  let messages = [];
  let source = null;
  
  if (viking && chatId) {
    try {
      const agentPath = viking.getAgentPath(agentId, clawId);
      log('DEBUG', `getHistory: 尝试从VK加载, sessionId=${sessionId}, agentPath=${agentPath}`);
      
      const sessionUri = `viking://session/${sessionId}`;
      const content = await viking.readContent(sessionUri + '/messages.jsonl');
      log('DEBUG', `getHistory: VK readContent返回, type=${typeof content}, length=${content ? content.length : 'null'}`);
      
      if (content && content.trim()) {
        const lines = content.trim().split('\n');
        log('DEBUG', `getHistory: 解析 ${lines.length} 行`);
        
        messages = lines.map(line => {
          try {
            const msg = JSON.parse(line);
            return {
              role: msg.role,
              content: msg.content || (msg.parts && msg.parts.map(p => p.text).join('')) || '',
              timestamp: msg.created_at ? new Date(msg.created_at).getTime() : Date.now(),
              source: DataSource.VIKING
            };
          } catch {
            return null;
          }
        }).filter(Boolean);
        
        source = DataSource.VIKING;
        log('INFO', `getHistory: 从VK加载成功, 消息数量=${messages.length}, source=${source}`);
      } else {
        log('DEBUG', 'getHistory: VK无消息内容');
      }
    } catch (e) {
      log('WARN', `从VK获取历史失败`, { error: e.message });
    }
  }
  
  if (messages.length === 0) {
    log('DEBUG', 'getHistory: 尝试从本地文件加载');
    const key = `${clawId}:${agentId}:${chatId}`;
    
    try {
      const chatData = groupManager.loadPrivateHistory(clawId, agentId, chatId);
      if (chatData.messages && chatData.messages.length > 0) {
        messages = chatData.messages.map(msg => ({
          role: msg.role,
          content: msg.content,
          timestamp: msg.timestamp,
          source: DataSource.LOCAL_FILE
        }));
        source = DataSource.LOCAL_FILE;
        log('INFO', `getHistory: 从本地文件加载成功, 消息数量=${messages.length}, source=${source}`);
      }
    } catch (e) {
      log('DEBUG', `getHistory: 本地文件读取失败: ${e.message}`);
    }
    
    if (messages.length === 0) {
      const memoryHistory = chatHistories.get(key) || [];
      if (memoryHistory.length > 0) {
        messages = memoryHistory.map(msg => ({
          role: msg.role,
          content: msg.content,
          timestamp: msg.timestamp,
          source: DataSource.MEMORY
        }));
        source = DataSource.MEMORY;
        log('INFO', `getHistory: 从内存加载成功, 消息数量=${messages.length}, source=${source}`);
      }
    }
  }
  
  const sortedMessages = [...messages].sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
  return sortedMessages.slice(-limit);
}

function loadAllHistories() {
  log('INFO', '历史从VK按需获取，不再启动时批量加载');
}

function broadcastStatus() {
  const statusData = {
    type: 'status_update',
    claws: CLAW_SERVERS.map(c => {
      const gatewayClient = gatewayClients.get(c.id);
      const gatewayConnected = gatewayClient && gatewayClient.authenticated;
      return {
        id: c.id,
        name: c.name,
        type: c.type,
        enabled: c.enabled,
        connected: gatewayConnected || c.connected || false,
        openclawAvailable: gatewayConnected || c.status === 'online',
        webhookStatus: gatewayConnected ? 'online' : (c.webhookUrl ? (c.status === 'online' ? 'online' : 'offline') : 'offline'),
        agents: c.agents || []
      };
    }),
    clients: clientManager.getStats()
  };
  broadcastToAll(statusData);
}

async function getAgentContextWithMemory(clawId, agentId, chatId) {
  const viking = global.openViking;
  if (!viking) {
    return { l0: { messages: [] }, l1: {}, l2: {} };
  }

  try {
    const sessionId = chatId === 'default' 
      ? `default-${clawId}-${agentId}`
      : chatId;
    const context = await viking.getAgentContext(agentId, clawId, sessionId);
    return context || { l0: { messages: [] }, l1: {}, l2: {} };
  } catch (e) {
    log('WARN', `获取VK上下文失败`, { error: e.message });
    return { l0: { messages: [] }, l1: {}, l2: {} };
  }
}

async function saveTaskExecutionTrace(taskBundle, executionResult) {
  const viking = global.openViking;
  if (!viking || !taskBundle.project_id) {
    log('WARN', '[Task] VK 未初始化或项目 ID 为空，跳过保存执行痕迹');
    return;
  }

  try {
    const traceUri = `viking://resources/projects/${taskBundle.project_id}/traces/`;
    const traceId = `trace_${Date.now()}`;
    const traceContent = {
      task_id: taskBundle.task_id,
      executor: taskBundle.target_executor,
      input: taskBundle.input_context,
      output: executionResult,
      status: executionResult.success ? 'success' : 'failed',
      duration: executionResult.duration || 0,
      created_at: new Date().toISOString(),
      claw_id: taskBundle.clawId,
      agent_id: taskBundle.agentId
    };

    await viking.write_file(
      `${traceUri}${traceId}.json`,
      JSON.stringify(traceContent, null, 2)
    );

    log('INFO', `[Task] 保存执行痕迹: ${traceId}`);
  } catch (error) {
    log('ERROR', `[Task] 保存执行痕迹失败: ${error.message}`);
  }
}

async function updateProjectProgress(taskBundle, executionResult) {
  const projectService = routeHandler.projectService;
  if (!projectService || !taskBundle.project_id) {
    log('WARN', '[Task] ProjectService 未初始化或项目 ID 为空，跳过更新项目进度');
    return;
  }

  try {
    const progressData = {
      task_id: taskBundle.task_id,
      status: executionResult.success ? 'completed' : 'failed',
      result: executionResult,
      timestamp: new Date().toISOString()
    };

    await projectService.saveProjectProgress(taskBundle.project_id, progressData);

    log('INFO', `[Task] 更新项目进度: ${taskBundle.project_id}`);
  } catch (error) {
    log('ERROR', `[Task] 更新项目进度失败: ${error.message}`);
  }
}

async function callOpenClawWebhook(clawId, agentId, message, history, chatId, ws, nodeId, memoryContext = null) {
  const claw = CLAW_SERVERS.find(s => s.id === clawId);
  if (!claw || !claw.enabled) {
    throw new Error(`Claw "${clawId}" 未启用或未配置`);
  }

  const gatewayClient = gatewayClients.get(clawId);
  if (!gatewayClient || !gatewayClient.authenticated) {
    throw new Error(`Gateway 客户端 ${clawId} 未连接或未认证`);
  }

  return callGatewayAgentWrapper(clawId, agentId, message, history, chatId, ws, nodeId);
}

async function callGatewayAgentWrapper(clawId, agentId, message, history, chatId, ws, nodeId) {
  const claw = CLAW_SERVERS.find(s => s.id === clawId);
  const agent = agentId || claw?.defaultAgent || 'main';
  
  const auditRecord = auditTimeline.record({
    type: 'agent_call',
    clawId,
    agentId: agent,
    action: 'call',
    details: { messageLength: message?.length || 0, historyLength: history?.length || 0, chatId }
  });
  
  const startTime = Date.now();
  
  log('INFO', `[Gateway] 调用 agent: ${agent}, session: ${chatId}`);

  const budgetCheck = budgetTracker.canProceed(clawId, agent);
  if (!budgetCheck.allowed) {
    auditTimeline.record({
      type: 'agent_call',
      clawId,
      agentId: agent,
      action: 'budget_exceeded',
      details: budgetCheck,
      error: budgetCheck.reason
    });
    
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({
        type: 'stream_error',
        clawId,
        agentId: agent,
        error: `预算超限: ${budgetCheck.reason}`
      }));
    }
    return { content: '', error: budgetCheck.reason };
  }

  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({
      type: 'stream_start',
      clawId,
      agentId: agent,
      agentName: claw?.agents?.find(a => a.id === agent)?.name || agent
    }));
  }

  let fullResponse = '';
  
  return new Promise((resolve, reject) => {
    const onChunk = (text) => {
      log('INFO', `[Gateway] 收到 chunk: ${text.substring(0, 50)}...`);
      fullResponse += text;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({
          type: 'stream_chunk',
          clawId,
          agentId: agent,
          agentName: claw?.agents?.find(a => a.id === agent)?.name || agent,
          text
        }));
      }
    };

    const onEnd = async (data) => {
      const duration = Date.now() - startTime;
      log('INFO', `[Gateway] 结束: error=${data?.error}, responseLen=${fullResponse.length}`);
      
      auditTimeline.record({
        type: 'agent_call',
        clawId,
        agentId: agent,
        action: 'response',
        details: { 
          messageLength: message?.length || 0,
          responseLength: fullResponse.length,
          chatId,
          runId: data?.runId
        },
        result: data?.error ? null : 'success',
        error: data?.error || null,
        duration
      });
      
      if (chatId && chatId !== 'default') {
        try {
          await extractMemoriesAfterChat(clawId, agentId, chatId);
        } catch (e) {
          log('WARN', `[Memory] 自动提取记忆失败: ${e.message}`);
        }
      }
      
      if (fullResponse) {
        const estimatedTokens = Math.ceil((message?.length || 0 + fullResponse.length) / 4);
        budgetTracker.recordUsage(clawId, agent, { tokens: estimatedTokens });
      }
      
      if (ws && ws.readyState === WebSocket.OPEN) {
        if (data?.error) {
          ws.send(JSON.stringify({
            type: 'stream_error',
            clawId,
            agentId: agent,
            agentName: claw?.agents?.find(a => a.id === agent)?.name || agent,
            error: data.error
          }));
        } else {
          ws.send(JSON.stringify({
            type: 'stream_end',
            clawId,
            agentId: agent,
            agentName: claw?.agents?.find(a => a.id === agent)?.name || agent,
            runId: data?.runId
          }));
        }
      }
      
      if (!data?.error && fullResponse) {
        log('DEBUG', `准备保存assistant消息: clawId=${clawId}, agent=${agent}, chatId=${chatId}, contentLen=${fullResponse.length}`);
        await saveMessage(clawId, agent, 'assistant', fullResponse, chatId);
        log('DEBUG', `saveMessage调用完成`);
      }
      
      resolve({ content: fullResponse, error: data?.error });
    };

    try {
      log('INFO', `[Gateway] 准备调用 callGatewayAgent: ${clawId}/${agent}`);
      callGatewayAgent(clawId, agent, message, chatId, history, onChunk, onEnd, null, ws, { clawId, agentId: agent, chatId });
      log('INFO', `[Gateway] callGatewayAgent 已调用`);
    } catch (err) {
      log('ERROR', `[Gateway] 调用失败: ${err.message}`);
      auditTimeline.record({
        type: 'agent_call',
        clawId,
        agentId: agent,
        action: 'error',
        error: err.message,
        duration: Date.now() - startTime
      });
      reject(err);
    }
  });
}

async function streamTextToClientAsync(text, onChunk, charDelay = 20) {
  if (!text || text.length === 0) return;
  const chars = Array.from(text);
  let index = 0;
  let buffer = '';

  return new Promise((resolve) => {
    function sendNext() {
      if (index >= chars.length) {
        if (buffer && onChunk) onChunk(buffer);
        resolve();
        return;
      }
      buffer += chars[index];
      index++;
      const shouldSend = buffer.length >= 3 || ['。', '！', '？', '\n', '.', '!', '?'].includes(chars[index - 1]);
      if (shouldSend && onChunk) {
        onChunk(buffer);
        buffer = '';
      }
      setTimeout(sendNext, charDelay);
    }
    sendNext();
  });
}

async function generateMockResponse(clawId, agentId, message) {
  const claw = CLAW_SERVERS.find(c => c.id === clawId);
  const agent = claw?.agents?.find(a => a.id === agentId) || { name: '助手', icon: '🤖' };
  
  const responses = [
    `你好！我是${agent.name}。收到你的消息：${message}`,
    `我是${agent.name}，很高兴为你服务。你说的是：${message}`,
    `收到！${agent.name}在这里。关于"${message}"，让我想想...`,
    `你好，我是${agent.name}。这是一个模拟回复，你说的是：${message}`
  ];

  await new Promise(r => setTimeout(r, 500 + Math.random() * 1000));
  return { content: responses[Math.floor(Math.random() * responses.length)], agentId, agentName: agent.name };
}

async function handlePrivateChat(ws, data) {
  const { clawId, agentId, message, content, chatId = 'default', nodeId, ragContext: clientRagContext } = data;

  const messageContent = content || message;
  const contentPreview = typeof messageContent === 'string' 
    ? messageContent.substring(0, 50) 
    : `[多模态消息: ${Array.isArray(messageContent) ? messageContent.length : 1} 部分]`;
  log('INFO', `[私聊] 收到消息: ${clawId}/${agentId}: ${contentPreview}...`);

  if (!clawId || !agentId || !messageContent) {
    ws.send(JSON.stringify({ type: 'error', error: '缺少必要参数' }));
    return;
  }

  const messageText = typeof messageContent === 'string' 
    ? messageContent 
    : (Array.isArray(messageContent) 
        ? messageContent.find(c => c.type === 'text')?.text || '' 
        : '');

  const installIntent = skillsManager.detectInstallIntent(messageText);
  if (installIntent) {
    log('INFO', `[SkillInstall] 检测到安装意图: ${installIntent.query}`);
    try {
      const searchResult = await skillsManager.searchSkillhub(installIntent.query);
      if (searchResult.success && searchResult.skills.length > 0) {
        ws.send(JSON.stringify({
          type: 'skill_install_suggest',
          clawId,
          agentId,
          query: installIntent.query,
          suggestions: searchResult.skills.slice(0, 5)
        }));
        return;
      } else {
        ws.send(JSON.stringify({
          type: 'skill_install_result',
          success: false,
          message: `未找到匹配 "${installIntent.query}" 的技能`
        }));
        return;
      }
    } catch (err) {
      log('ERROR', `[SkillInstall] 搜索失败: ${err.message}`);
    }
  }
  // === 技能安装意图检测结束 ===

  let fullMessage = messageContent;

  // === CLI 工具匹配 ===
  const skillMatch = skillsManager.testMatch(messageText);
  if (skillMatch.templates.length > 0) {
    const topMatch = skillMatch.templates[0];
    if (topMatch.template.category === 'cli') {
      try {
        log('INFO', `[ToolManager] 匹配到 CLI 工具: ${topMatch.template.id}`);
        const result = await toolManager.execute(
          topMatch.template.id, 
          {},
          { source: 'internal-skill', clawId, agentId }
        );
        if (result.success && result.result && result.result.stdout) {
          fullMessage = `${messageContent}\n\n[CLI执行结果]:\n${result.result.stdout}\n[CLI执行结果结束]`;
          log('INFO', `[ToolManager] CLI 执行成功，输出长度: ${result.result.stdout.length}`);
        }
      } catch (err) {
        log('WARN', `[ToolManager] CLI 执行失败: ${err.message}`);
      }
    }
  }

  setAgentProcessing(clawId, agentId, true, contentPreview);
  
  const shouldPlanTodos = messageText.length > 20 && (
    messageText.includes('帮我') || 
    messageText.includes('请') || 
    messageText.includes('需要') ||
    messageText.includes('分析') ||
    messageText.includes('查询') ||
    messageText.includes('写') ||
    messageText.includes('检查')
  );
  
  if (shouldPlanTodos) {
    try {
      const todos = todoWriteManager.planFromMessage(messageText, { clawId, agentId });
      if (todos.length > 0) {
        ws.send(JSON.stringify({
          type: 'todos',
          clawId,
          agentId,
          todos
        }));
        agentStateManager.updateTodos(agentId, clawId, todos);
        log('INFO', `[TodoWrite] 已规划 ${todos.length} 个任务`);
      }
    } catch (err) {
      log('WARN', `[TodoWrite] 规划任务失败: ${err.message}`);
    }
  }
  
  const ragKeywords = ['知识库', '文档', '请问', '查一下', '资料', '文件', 'wiki', '百科', 'help', '使用说明', '产品信息', '公司', '产品'];
  const messageLower = message.toLowerCase();
  const shouldRag = clientRagContext || ragKeywords.some(k => messageLower.includes(k.toLowerCase()));
  
  if (shouldRag) {
    try {
      const docs = await ragClient.listDocuments();
      if (docs.documents && docs.documents.length > 0) {
        log('INFO', `[RAG] 触发条件满足，检索知识库，文档数: ${docs.documents.length}`);
        const ragResult = await ragClient.query(message, 'mix');
        if (ragResult && ragResult.response) {
          fullMessage = `${message}\n\n[知识库检索结果]:\n${ragResult.response}\n[知识库检索结果结束]\n\n请根据以上知识库内容回答用户问题。如果知识库没有相关信息，请如实告知用户。`;
          log('INFO', `[RAG] 已附加知识库上下文，长度: ${ragResult.response.length}`);
        }
      }
    } catch (err) {
      log('WARN', `[RAG] 自动检索失败: ${err.message}，继续普通对话`);
    }
  }

  await saveMessage(clawId, agentId, 'user', fullMessage, chatId);

  const claw = CLAW_SERVERS.find(c => c.id === clawId);
  if (!claw || !claw.enabled) {
    ws.send(JSON.stringify({ type: 'error', error: `Claw "${clawId}" 未启用或未配置` }));
    return;
  }

  try {
    const history = await getHistory(clawId, agentId, chatId);
    const memoryContext = await getAgentContextWithMemory(clawId, agentId, chatId);
    const agent = claw.agents?.find(a => a.id === agentId);
    
    if (claw.type === 'hermes') {
      log('INFO', `[私聊] 通过 Hermes: ${clawId}/${agentId}`);
      ws.send(JSON.stringify({ type: 'stream_start', clawId, agentId, chatId, nodeId }));

      let fullResponse = '';

      await hermesProxy.chatStream(
        fullMessage,
        {
          history: history,
          systemPrompt: agent?.systemPrompt || '',
          model: agent?.hermesModel || claw.model || 'qwen3.6-27b'
        },
        (chunk) => {
          fullResponse += chunk;
          ws.send(JSON.stringify({
            type: 'stream_chunk',
            clawId,
            agentId,
            chatId,
            text: chunk,
            nodeId
          }));
        },
        () => {
          ws.send(JSON.stringify({ type: 'stream_end', clawId, agentId, chatId, nodeId }));
          saveMessage(clawId, agentId, 'assistant', fullResponse, chatId);
        },
        (error) => {
          ws.send(JSON.stringify({ type: 'error', clawId, agentId, error, nodeId }));
        }
      );
    } else if (claw.type === 'mock') {
      ws.send(JSON.stringify({ type: 'stream_start', clawId, agentId, chatId, nodeId }));
      const response = await generateMockResponse(clawId, agentId, fullMessage);
      await streamTextToClientAsync(response.content, (chunk) => {
        ws.send(JSON.stringify({ type: 'stream_chunk', clawId, agentId, chatId, text: chunk, nodeId }));
      });
      ws.send(JSON.stringify({ type: 'stream_end', clawId, agentId, chatId, nodeId }));
      await saveMessage(clawId, agentId, 'assistant', response.content, chatId);
    } else if (claw.type === 'local' && localClawHandler) {
      log('INFO', `[私聊] 调用本地 Claw: ${clawId}/${agentId}`);
      ws.send(JSON.stringify({ type: 'stream_start', clawId, agentId, chatId, nodeId }));
      
      try {
        const response = await localClawHandler.streamChat({
          agentId,
          message: fullMessage,
          conversationId: chatId,
          history: history.map(h => ({ role: h.role, content: h.content }))
        }, async (chunk, fullContent) => {
          ws.send(JSON.stringify({ type: 'stream_chunk', clawId, agentId, chatId, text: chunk, nodeId }));
        });
        
        ws.send(JSON.stringify({ type: 'stream_end', clawId, agentId, chatId, nodeId }));
        await saveMessage(clawId, agentId, 'assistant', response.content, chatId);
      } catch (localError) {
        log('ERROR', `[私聊] 本地 Claw 调用失败: ${localError.message}`);
        ws.send(JSON.stringify({ type: 'error', clawId, agentId, error: localError.message, nodeId }));
      }
    } else {
      log('INFO', `[私聊] 调用 Gateway: ${clawId}/${agentId}，带VK记忆上下文`);
      await callOpenClawWebhook(clawId, agentId, fullMessage, history, chatId, ws, nodeId, memoryContext);
    }
  } catch (error) {
    log('ERROR', `处理私聊失败: ${error.message}`);
    ws.send(JSON.stringify({ type: 'error', clawId, agentId, error: error.message, nodeId }));
  } finally {
    setAgentProcessing(clawId, agentId, false);
  }
}

async function handleGroupMessage(ws, data) {
  const { groupId, from, content, topicId, mentions, nodeId } = data;

  if (!groupId || !content) {
    ws.send(JSON.stringify({ type: 'error', error: '缺少必要参数' }));
    return;
  }

  const group = groupManager.getGroup(groupId);
  if (!group) {
    ws.send(JSON.stringify({ type: 'error', error: '群聊不存在' }));
    return;
  }

  const message = groupManager.addMessage(groupId, {
    from: from || { id: 'user', name: '用户', type: 'user' },
    content,
    mentions: mentions || [],
    timestamp: new Date().toISOString()
  }, topicId);

  broadcastToGroup(groupId, { type: 'group_message', groupId, message });

  const strategy = group.settings?.routingStrategy || 'mention';
  const routingResult = agentRouter.resolveRouting(content, group, strategy);
  
  log('INFO', `[AgentRouter] 群聊 ${groupId} 路由策略: ${strategy}, 结果: ${routingResult.reason}`);
  
  if (routingResult.nextIndex !== undefined) {
    agentRouter.updateGroupRoutingIndex(group, routingResult.nextIndex);
    groupManager.saveGroup(groupId);
  }

  const targetMembers = routingResult.targetMembers;
  
  if (targetMembers.length === 0) {
    log('DEBUG', `[AgentRouter] 无目标成员，跳过回复`);
    return;
  }

  for (const member of targetMembers) {
    if (!member.enabled || member.replyMode === 'manual') {
      continue;
    }

    setTimeout(async () => {
      try {
        const claw = CLAW_SERVERS.find(c => c.id === member.clawId);
        let responseContent;
        
        let messageContent = content;
        if (routingResult.coordinatorMessage) {
          messageContent = routingResult.coordinatorMessage;
        }
        
        if (claw && claw.type !== 'mock' && claw.type !== 'local') {
          const result = await callOpenClawWebhookForGroup(member.clawId, member.agentId, messageContent, groupId);
          responseContent = result.content;
        } else {
          const response = await generateMockResponse(member.clawId, member.agentId, messageContent);
          responseContent = response.content;
        }

        const replyMessage = groupManager.addMessage(groupId, {
          from: {
            id: member.agentId,
            name: member.name || member.agentId,
            type: 'agent',
            clawId: member.clawId,
            agentId: member.agentId
          },
          content: responseContent,
          timestamp: new Date().toISOString()
        }, topicId);

        broadcastToGroup(groupId, { type: 'group_message', groupId, message: replyMessage });
      } catch (e) {
        log('ERROR', `生成回复失败: ${e.message}`);
      }
    }, 500 + Math.random() * 1500);
  }
}

async function callOpenClawWebhookForGroup(clawId, agentId, message, groupId) {
  const claw = CLAW_SERVERS.find(s => s.id === clawId);
  if (!claw || !claw.enabled) return { content: '' };

  const gatewayClient = gatewayClients.get(clawId);
  if (!gatewayClient || !gatewayClient.authenticated) {
    throw new Error(`Gateway 客户端 ${clawId} 未连接或未认证`);
  }

  const agent = agentId || claw.defaultAgent || 'main';
  const sessionId = `group-${groupId}`;
  
  log('DEBUG', `[Gateway] 群聊调用 agent: ${agent}, session: ${sessionId}`);

  let fullResponse = '';
  
  return new Promise((resolve, reject) => {
    const onChunk = (text) => {
      fullResponse += text;
    };

    const onEnd = (data) => {
      resolve({ content: fullResponse });
    };

    try {
      callGatewayAgent(clawId, agent, message, sessionId, [], onChunk, onEnd);
    } catch (err) {
      log('ERROR', `[Gateway] 群聊调用失败: ${err.message}`);
      reject(err);
    }
  });
}

async function handleRagQuery(ws, data) {
  const { query, mode, nodeId } = data;
  
  if (!query) {
    ws.send(JSON.stringify({ 
      type: 'rag_error', 
      error: '查询内容不能为空',
      nodeId 
    }));
    return;
  }

  try {
    ws.send(JSON.stringify({ 
      type: 'rag_start', 
      nodeId 
    }));

    const result = await ragClient.query(query, mode || 'mix');
    
    if (result.success) {
      ws.send(JSON.stringify({ 
        type: 'rag_result', 
        answer: result.answer,
        sources: result.sources || [],
        nodeId 
      }));
    } else {
      ws.send(JSON.stringify({ 
        type: 'rag_error', 
        error: result.error || '查询失败',
        nodeId 
      }));
    }
  } catch (err) {
    log('ERROR', `RAG WebSocket 查询失败: ${err.message}`);
    ws.send(JSON.stringify({ 
      type: 'rag_error', 
      error: err.message,
      nodeId 
    }));
  }
}

function handleGetRagStatus(ws) {
  ragClient.getStatus()
    .then(result => {
      ws.send(JSON.stringify({ 
        type: 'rag_status', 
        ...result 
      }));
    })
    .catch(err => {
      ws.send(JSON.stringify({ 
        type: 'rag_status', 
        status: 'error',
        error: err.message 
      }));
    });
}

function handleWebSocketMessage(ws, data) {
  try {
    const parsed = JSON.parse(data);

    switch (parsed.type) {
      case 'ping':
        ws.send(JSON.stringify({ type: 'pong', timestamp: Date.now() }));
        break;

      case 'identify':
        ws._clientId = clientManager.addClient(ws, {
          isBrowserClient: parsed.isBrowser || false,
          userId: parsed.userId,
          userAgent: parsed.userAgent
        });
        ws.send(JSON.stringify({ type: 'identified', clientId: ws._clientId }));
        broadcastStatus();
        break;

      case 'register_uni_ai':
        if (parsed.clawId && ws._clientId) {
          clientManager.registerUniAiClient(parsed.clawId, ws._clientId);
          ws.send(JSON.stringify({ type: 'uni_ai_registered', clawId: parsed.clawId }));
          broadcastStatus();
        }
        break;

      case 'private_chat':
        log('INFO', `[WebSocket] 收到 private_chat 消息: ${JSON.stringify(parsed).substring(0, 100)}`);
        handlePrivateChat(ws, parsed);
        break;

      case 'group_message':
        handleGroupMessage(ws, parsed);
        break;

      case 'get_history':
        (async () => {
          const history = await getHistory(parsed.clawId, parsed.agentId, parsed.chatId, parsed.limit || 20);
          ws.send(JSON.stringify({ type: 'history', clawId: parsed.clawId, agentId: parsed.agentId, history }));
        })();
        break;

      case 'get_status':
        broadcastStatus();
        break;

      case 'chat':
        if (parsed.chat_id && parsed.text) {
          const clawId = ws.uniAiClawId || parsed.claw_id || 'default';
          const agentId = parsed.agent_id || 'main';
          handlePrivateChat(ws, {
            clawId,
            agentId,
            message: parsed.text,
            chatId: parsed.chat_id,
            nodeId: parsed.node_id
          });
        }
        break;

      case 'rag_query':
        log('INFO', `[WebSocket] 收到 RAG 查询: ${parsed.query?.substring(0, 50)}...`);
        handleRagQuery(ws, parsed);
        break;

      case 'get_rag_status':
        handleGetRagStatus(ws);
        break;

      case 'get_todos':
        (async () => {
          const { clawId, agentId } = parsed;
          const todos = todoWriteManager.getTodos(clawId, agentId);
          ws.send(JSON.stringify({
            type: 'todos',
            clawId,
            agentId,
            todos
          }));
        })();
        break;

      case 'update_todo':
        (async () => {
          const { clawId, agentId, todoId, status } = parsed;
          try {
            const updatedTodo = todoWriteManager.setStatus(todoId, status, { clawId, agentId });
            ws.send(JSON.stringify({
              type: 'todo_update',
              clawId,
              agentId,
              todo: updatedTodo
            }));
            const todos = todoWriteManager.getTodos(clawId, agentId);
            agentStateManager.updateTodos(agentId, clawId, todos);
          } catch (err) {
            ws.send(JSON.stringify({
              type: 'error',
              error: `更新任务失败: ${err.message}`
            }));
          }
        })();
        break;

      case 'add_todo':
        (async () => {
          const { clawId, agentId, content, priority } = parsed;
          try {
            const newTodo = todoWriteManager.addTodo(clawId, agentId, content, priority);
            ws.send(JSON.stringify({
              type: 'todo_update',
              clawId,
              agentId,
              todo: newTodo
            }));
            const todos = todoWriteManager.getTodos(clawId, agentId);
            agentStateManager.updateTodos(agentId, clawId, todos);
          } catch (err) {
            ws.send(JSON.stringify({
              type: 'error',
              error: `添加任务失败: ${err.message}`
            }));
          }
        })();
        break;

      case 'clear_todos':
        (async () => {
          const { clawId, agentId } = parsed;
          todoWriteManager.clearTodos(clawId, agentId);
          agentStateManager.updateTodos(agentId, clawId, []);
          ws.send(JSON.stringify({
            type: 'todos_cleared',
            clawId,
            agentId
          }));
        })();
        break;

      default:
        log('DEBUG', `未知消息类型: ${parsed.type}`);
    }
  } catch (error) {
    log('ERROR', `处理消息失败: ${error.message}`);
    ws.send(JSON.stringify({ type: 'error', error: error.message }));
  }
}

initLocalClawHandler();

const routeHandler = registerAllRoutes({
  gatewayClients,
  skillsManager,
  groupManager,
  agentStateManager,
  healthCheck,
  clientManager,
  CLAW_SERVERS,
  budgetTracker,
  auditTimeline,
  notificationCenter,
  eventBus,
  providerManager,
  toolManager,
  ragClient,
  openViking: global.openViking,
  DATA_PATH,
  log,
  broadcastToAll,
  cronScheduler,
  devicePairingSecurity,
  secretManager,
  agentRoster,
  localTokenAuth,
  systemMonitor,
  getHistory,
  MAX_UPLOAD_SIZE,
  promptTemplateManager,
  localClawHandler,
  projectService: new ProjectService({
    vikingClient: global.openViking,
    sessionStateManager: agentStateManager
  }),
  taskBundle: TaskBundle,
  taskCompiler: null,
  codeSearchEngine,
  subagentExecutor,
  webSearchProvider,
  miroThinkerProvider,
  qccProvider,
  capabilityRegistry,
  mcpServiceManager,
  mcpConfigManager
});

routeHandler.taskCompiler = new TaskCompiler({
  vikingClient: global.openViking,
  projectService: routeHandler.projectService
});

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  const corsOrigin = getCorsOrigin(req);
  res.setHeader('Access-Control-Allow-Origin', corsOrigin);
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    res.writeHead(200);
    res.end();
    return;
  }

  if (url.pathname === '/' || url.pathname === '/index.html') {
    const indexPath = path.join(__dirname, '..', 'public', 'index.html');
    if (fs.existsSync(indexPath)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(fs.readFileSync(indexPath));
    } else {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Index file not found');
    }
    return;
  }

  // 🔌 检查插件路由 (优先于核心路由) - 使用Express应用实例
  if (global.pluginApp) {
    try {
      // 将原生HTTP请求转换为Express兼容格式
      await new Promise((resolve, reject) => {
        global.pluginApp(req, res, (err) => {
          if (err) return reject(err);
          // 如果Express没有处理这个请求，resolve继续
          resolve();
        });
      });
      
      // 检查响应是否已经结束（表示Express已处理）
      if (res.writableEnded) {
        return;
      }
    } catch (error) {
      console.error('[Plugin App] Error:', error.message);
      console.error('[Plugin App] Stack:', error.stack);
      // 如果出错且响应未结束，返回错误
      if (!res.writableEnded) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Plugin route error', details: error.message }));
        return;
      }
    }
  }

  const handled = await routeHandler(req, res, url);
  if (handled) return;

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Not found' }));
});

const wss = new WebSocket.Server({ server });

wss.on('connection', (ws, req) => {
  const ip = req.socket.remoteAddress;
  log('INFO', `WebSocket 连接: ${ip}`);

  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });

  ws.on('message', (data) => {
    ws.isAlive = true;
    handleWebSocketMessage(ws, data.toString());
  });

  ws.on('close', () => {
    if (ws._clientId) {
      clientManager.removeClient(ws._clientId);
    }
    log('INFO', `WebSocket 断开: ${ip}`);
  });

  ws.on('error', (error) => {
    log('ERROR', `WebSocket 错误: ${error.message}`);
  });
});

const heartbeatInterval = setInterval(() => {
  wss.clients.forEach((ws) => {
    if (!ws.isAlive) {
      log('WARN', '心跳超时，断开连接');
      return ws.terminate();
    }
    ws.isAlive = false;
    ws.ping();
  });
}, HEARTBEAT_INTERVAL);

wss.on('close', () => {
  clearInterval(heartbeatInterval);
});

// 初始化新模块
(async () => {
  await skillsManager.init();
  await promptTemplateManager.init();
  
  // 初始化记忆客户端 (优先 OpenChronicle, 回退 OpenViking)
  const useOC = process.env.USE_OPENCHRONICLE !== 'false';
  let openViking = null;

  if (useOC) {
    try {
      const ocClient = new OpenChronicleClient(
        process.env.OPENCHRONICLE_API_URL || 'http://localhost:8000',
        process.env.OPENCHRONICLE_API_KEY || ''
      );
      await ocClient.init();
      openViking = ocClient;
      global.openViking = ocClient;
      console.log('[OpenChronicleClient] 初始化完成 -', ocClient.baseUrl);
    } catch (ocErr) {
      console.warn('[OpenChronicleClient] 初始化失败, 回退到 OpenViking:', ocErr.message);
    }
  }

  if (!openViking) {
    openViking = new OpenVikingClient(
      process.env.OPENVIKING_API_URL || 'http://localhost:9622',
      process.env.OPENVIKING_API_KEY
    );
    await openViking.init();
    global.openViking = openViking;
    console.log('[OpenVikingClient] Python API 客户端初始化完成');
  }
  
  // 初始化语音处理器
  const voiceHandler = new VoiceMessageHandler(DATA_PATH);
  global.voiceHandler = voiceHandler;
  console.log('[VoiceHandler] 语音处理器初始化完成');
  
  console.log('模块初始化完成');
  
  initGatewayClients();
  
  // 初始化代码搜索引擎
  codeSearchEngine.init().then(() => {
    console.log('[CodeSearch] 代码搜索引擎初始化完成');
  }).catch(err => {
    console.warn('[CodeSearch] 代码搜索引擎初始化失败:', err.message);
  });
  
  // 注册能力到能力注册表
  capabilityRegistry.register({
    id: 'code-search',
    name: '代码搜索',
    type: 'search',
    category: 'code',
    description: '语义化代码搜索',
    tags: ['代码', '搜索', 'code', 'search', 'semantic'],
    permissions: ['read']
  });
  
  capabilityRegistry.register({
    id: 'web-search',
    name: '网络搜索',
    type: 'search',
    category: 'web',
    description: '搜索互联网信息',
    tags: ['网络', '搜索', 'web', 'internet'],
    permissions: ['read']
  });
  
  capabilityRegistry.register({
    id: 'file-operations',
    name: '文件操作',
    type: 'file',
    category: 'system',
    description: '文件读写和操作',
    tags: ['文件', '读写', 'file', 'io'],
    permissions: ['read', 'write', 'delete']
  });
  
  capabilityRegistry.register({
    id: 'subagent',
    name: '子代理',
    type: 'agent',
    category: 'agent',
    description: '创建和管理子代理执行任务',
    tags: ['子代理', '任务', 'subagent', 'task'],
    permissions: ['create', 'execute', 'terminate']
  });
  
  console.log('[CapabilityRegistry] 能力注册完成:', capabilityRegistry.getStats());
})();

loadAllHistories();

startProxyServer();

server.listen(PORT, HOST, () => {
  log('INFO', `MGChat Lite 服务器启动`, { host: HOST, port: PORT, dataPath: DATA_PATH, pid: process.pid });
  log('INFO', `WebSocket 端点: ws://${HOST}:${PORT}`);
  log('INFO', `HTTP API: http://${HOST}:${PORT}/api/`);
  log('INFO', `前端界面: http://${HOST}:${PORT}/`);
});

process.on('uncaughtException', (error) => {
  log('ERROR', `未捕获异常: ${error.message}`, { stack: error.stack });
});

process.on('unhandledRejection', (reason, promise) => {
  log('ERROR', `未处理的 Promise 拒绝: ${reason}`);
});

// ==========================================
// ⭐ 增量加载可选插件 (多用户 + Hermes + Admin)
// ==========================================

try {
  require('./plugins/enhanced-auth')();
} catch(e) {
  console.warn('[可选] 增强插件未安装或加载失败,跳过 (不影响核心功能)');
  console.warn('[可选] 错误详情:', e.message);
}
