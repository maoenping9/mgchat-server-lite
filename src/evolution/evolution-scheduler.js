const { CronJob } = require('cron');
const fetch = require('node-fetch').default || require('node-fetch');
const path = require('path');
const fs = require('fs');
const evolutionConfig = require('../config/evolution-config');
const { FeishuNotifier } = require('./feishu-notifier');
const { ClawFeedClient } = require('./clawfeed-client');
const { AutoResearchEngine } = require('./auto-research-engine');
const { CheckpointManager } = require('./checkpoint-manager');
const { SandboxManager } = require('./sandbox-manager');

class EvolutionScheduler {
  constructor(config = {}) {
    this.config = { ...evolutionConfig.evolution, ...config };
    this.approvalConfig = evolutionConfig.approval;
    this.discoveryConfig = evolutionConfig.discovery;
    
    this.feishuNotifier = new FeishuNotifier();
    this.clawfeedClient = new ClawFeedClient();
    this.autoResearchEngine = new AutoResearchEngine();
    this.checkpointManager = null;
    this.sandboxManager = null;
    
    this.cronJobs = [];
    this.directionsQueue = [];
    this.isRunning = false;
    this.lastDiscoveryTime = null;
  }

  async initialize() {
    this.checkpointManager = await new CheckpointManager().initialize();
    this.sandboxManager = await new SandboxManager().initialize();
    
    this._setupCronJobs();
    
    await this._restorePendingDirections();
    
    console.log('[EvolutionScheduler] Initialized');
    return this;
  }

  _setupCronJobs() {
    for (const time of this.approvalConfig.times) {
      const [hour, minute] = time.split(':').map(Number);
      
      const job = new CronJob(
        `${minute} ${hour} * * *`,
        () => this._onApprovalTime(),
        null,
        true,
        this.approvalConfig.timezone
      );
      
      this.cronJobs.push(job);
      console.log(`[EvolutionScheduler] Scheduled approval at ${time}`);
    }

    const discoveryJob = new CronJob(
      '0 */6 * * *',
      () => this._runDiscovery(),
      null,
      true,
      this.approvalConfig.timezone
    );
    this.cronJobs.push(discoveryJob);

    const experimentJob = new CronJob(
      '0 2 * * *',
      () => this._runExperiment(),
      null,
      true,
      this.approvalConfig.timezone
    );
    this.cronJobs.push(experimentJob);

    const hourlyStatusJob = new CronJob(
      '0 * * * *',
      () => this._sendHourlyStatus(),
      null,
      true,
      this.approvalConfig.timezone
    );
    this.cronJobs.push(hourlyStatusJob);
    console.log('[EvolutionScheduler] Scheduled hourly status report');
  }

  async _onApprovalTime() {
    console.log('[EvolutionScheduler] Approval time reached');
    
    const pendingDirections = await this.checkpointManager.getDirections('pending');
    
    if (pendingDirections.length === 0) {
      await this.feishuNotifier.sendTextMessage('⏰ 审批时间到，但暂无待审批的进化方向');
      return;
    }
    
    await this.feishuNotifier.sendApprovalRequest(pendingDirections);
  }

  async _runDiscovery() {
    console.log('[EvolutionScheduler] Running discovery...');
    this.lastDiscoveryTime = new Date();
    
    const directions = [];
    
    if (this.discoveryConfig.github.enabled) {
      const githubDirections = await this._discoverFromGitHub();
      directions.push(...githubDirections);
    }
    
    if (this.discoveryConfig.news.enabled) {
      const newsDirections = await this._discoverFromNews();
      directions.push(...newsDirections);
    }
    
    for (const dir of directions) {
      await this.checkpointManager.saveDirection(dir);
      this.directionsQueue.push(dir);
    }
    
    if (directions.length > 0) {
      await this.feishuNotifier.sendEvolutionReport(directions);
    }
    
    console.log(`[EvolutionScheduler] Discovery complete, found ${directions.length} directions`);
  }

  async _sendHourlyStatus() {
    console.log('[EvolutionScheduler] Sending hourly status...');
    
    const status = this.getStatus();
    const pending = await this.checkpointManager.getDirections('pending');
    const approved = await this.checkpointManager.getDirections('approved');
    const experiments = await this.checkpointManager.getExperiments();
    const recentExperiments = experiments.slice(-3);
    
    let gpuStatus = '未知';
    try {
      const { execSync } = require('child_process');
      const gpuInfo = execSync('nvidia-smi --query-gpu=utilization.gpu,memory.used,memory.total --format=csv,noheader,nounits 2>/dev/null', { encoding: 'utf-8' }).trim();
      const [util, memUsed, memTotal] = gpuInfo.split(', ').map(s => s.trim());
      gpuStatus = `GPU: ${util}% | 显存: ${memUsed}/${memTotal}MB`;
    } catch (e) {
      gpuStatus = 'GPU: 无法获取';
    }
    
    let trainingStatus = '空闲';
    try {
      const { execSync } = require('child_process');
      const trainProcess = execSync('pgrep -f "train.py" 2>/dev/null', { encoding: 'utf-8' }).trim();
      if (trainProcess) {
        trainingStatus = '训练中 🔄';
      }
    } catch (e) {}
    
    const now = new Date();
    const timeStr = now.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' });
    
    let message = `⏰ **每小时状态报告**\n`;
    message += `📅 ${timeStr}\n\n`;
    message += `━━━━━━━━━━━━━━━━\n`;
    message += `📊 **系统状态**\n`;
    message += `• 运行中: ${status.isRunning ? '✅ 是' : '❌ 否'}\n`;
    message += `• ${gpuStatus}\n`;
    message += `• 训练状态: ${trainingStatus}\n\n`;
    message += `📋 **队列状态**\n`;
    message += `• 待审批: ${pending.length} 个\n`;
    message += `• 已批准: ${approved.length} 个\n`;
    message += `• 队列大小: ${status.queueSize}\n\n`;
    
    if (recentExperiments.length > 0) {
      message += `🧪 **最近实验**\n`;
      for (const exp of recentExperiments) {
        const result = exp.success ? '✅ 成功' : '❌ 失败';
        message += `• ${exp.id}: ${result}\n`;
      }
      message += `\n`;
    }
    
    if (status.lastDiscoveryTime) {
      message += `🔍 上次发现: ${new Date(status.lastDiscoveryTime).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}\n`;
    }
    
    await this.feishuNotifier.sendTextMessage(message);
  }

  async _discoverFromGitHub() {
    const directions = [];
    
    try {
      const topics = this.discoveryConfig.github.topics;
      const query = topics.map(t => `topic:${t}`).join('+');
      const url = `https://api.github.com/search/repositories?q=${query}&sort=stars&order=desc&per_page=${this.discoveryConfig.github.maxResults}`;
      
      const response = await fetch(url);
      
      if (!response.ok) {
        throw new Error(`GitHub API error: ${response.status}`);
      }
      
      const data = await response.json();
      
      for (const repo of data.items || []) {
        const category = this._classifyRepository(repo);
        
        directions.push({
          id: `github_${repo.id}`,
          title: repo.full_name,
          description: repo.description || '',
          category,
          source: 'GitHub',
          url: repo.html_url,
          relevanceScore: repo.stargazers_count / 100000,
          createdAt: new Date().toISOString(),
          type: 'github'
        });
      }
    } catch (error) {
      console.error('[EvolutionScheduler] GitHub discovery failed:', error.message);
    }
    
    return directions;
  }

  async _discoverFromNews() {
    try {
      const digests = await this.clawfeedClient.getDigests();
      return this.clawfeedClient.extractEvolutionDirections(digests);
    } catch (error) {
      console.error('[EvolutionScheduler] News discovery failed:', error.message);
      return [];
    }
  }

  _classifyRepository(repo) {
    const name = (repo.name || '').toLowerCase();
    const description = (repo.description || '').toLowerCase();
    const topics = (repo.topics || []).join(' ').toLowerCase();
    const text = `${name} ${description} ${topics}`;
    
    if (text.includes('agent') || text.includes('assistant') || text.includes('bot')) {
      return 'new_agent';
    }
    if (text.includes('framework') || text.includes('library') || text.includes('sdk') || text.includes('tool')) {
      return 'new_software';
    }
    if (text.includes('optimize') || text.includes('performance') || text.includes('benchmark')) {
      return 'optimization';
    }
    if (text.includes('train') || text.includes('model') || text.includes('experiment')) {
      return 'experiment';
    }
    
    return 'article';
  }

  async _runExperiment() {
    if (!evolutionConfig.gpu.enabled) {
      console.log('[EvolutionScheduler] GPU training disabled, skipping experiment');
      return;
    }
    
    console.log('[EvolutionScheduler] Running experiment...');
    
    const result = await this.autoResearchEngine.runExperiment();
    
    await this.checkpointManager.saveExperiment({
      id: `exp_${Date.now()}`,
      ...result,
      completedAt: new Date().toISOString()
    });
    
    await this.feishuNotifier.sendExperimentResult(result);
    
    if (result.success && result.shouldKeep) {
      await this.autoResearchEngine.commitChanges(`Experiment improvement: ${result.improvement}`);
    } else if (result.success) {
      await this.autoResearchEngine.rollback();
    }
  }

  async handleUserDirection(direction) {
    const dir = {
      id: `user_${Date.now()}`,
      title: direction.title || direction,
      description: direction.description || '',
      category: direction.category || 'optimization',
      source: 'User',
      url: '',
      relevanceScore: 1.0,
      createdAt: new Date().toISOString(),
      type: 'user_specified',
      status: 'pending'
    };
    
    await this.checkpointManager.saveDirection(dir);
    this.directionsQueue.push(dir);
    
    await this.feishuNotifier.sendTextMessage(`📥 已接收用户指定的进化方向: ${dir.title}`);
    
    return dir;
  }

  async handleApproval(directionId, approved) {
    const status = approved ? 'approved' : 'rejected';
    await this.checkpointManager.updateDirectionStatus(directionId, status);
    
    if (approved) {
      const directions = await this.checkpointManager.getDirections(status);
      const direction = directions.find(d => d.id === directionId);
      if (direction) {
        await this._executeDirection(direction);
      }
    }
    
    return { success: true, status };
  }

  async _executeDirection(direction) {
    console.log(`[EvolutionScheduler] Executing direction: ${direction.title}`);
    
    switch (direction.category) {
      case 'new_agent':
        await this._generateNewAgent(direction);
        break;
      case 'new_software':
        await this._integrateSoftware(direction);
        break;
      case 'optimization':
        await this._applyOptimization(direction);
        break;
      case 'experiment':
        await this._runExperiment();
        break;
      default:
        console.log(`[EvolutionScheduler] No specific action for category: ${direction.category}`);
    }
    
    await this.checkpointManager.updateDirectionStatus(direction.id, 'executed');
  }

  async _generateNewAgent(direction) {
    const agentId = `agent_${Date.now()}`;
    const agentName = direction.title.replace(/[^a-zA-Z0-9]/g, '_').toLowerCase();
    
    const agentConfig = {
      id: agentId,
      name: direction.title,
      icon: '🤖',
      enabled: true,
      llmProvider: evolutionConfig.agentGeneration.defaultProvider,
      systemPrompt: `你是${direction.title}。${direction.description}`,
      skills: [],
      tools: evolutionConfig.agentGeneration.defaultTools,
      maxToolIterations: 0,
      temperature: 0.7,
      maxTokens: 4096
    };
    
    const agentCodePath = path.join(
      evolutionConfig.agentGeneration.outputDir,
      `${agentName}.js`
    );
    
    const agentCode = this._generateAgentCode(agentConfig);
    fs.writeFileSync(agentCodePath, agentCode);
    
    await this.checkpointManager.saveGeneratedAgent({
      id: agentId,
      name: agentConfig.name,
      config: agentConfig,
      codePath: agentCodePath,
      status: 'created'
    });
    
    await this.feishuNotifier.sendTextMessage(
      `🤖 新智能体已生成: ${agentConfig.name}\n配置文件: ${agentCodePath}`
    );
    
    return agentConfig;
  }

  _generateAgentCode(config) {
    return `// Auto-generated agent: ${config.name}
// Generated at: ${new Date().toISOString()}

module.exports = {
  id: '${config.id}',
  name: '${config.name}',
  icon: '${config.icon}',
  enabled: ${config.enabled},
  llmProvider: '${config.llmProvider}',
  systemPrompt: \`${config.systemPrompt}\`,
  skills: ${JSON.stringify(config.skills)},
  tools: ${JSON.stringify(config.tools)},
  maxToolIterations: ${config.maxToolIterations},
  temperature: ${config.temperature},
  maxTokens: ${config.maxTokens}
};
`;
  }

  async _integrateSoftware(direction) {
    console.log(`[EvolutionScheduler] Integrating software: ${direction.title}`);
    
    if (direction.url && direction.url.includes('github.com')) {
      const repoName = direction.url.split('/').slice(-1)[0];
      const cloneDir = path.join('./data/evolution/software', repoName);
      
      if (!fs.existsSync(cloneDir)) {
        await this.sandboxManager.execute('git', ['clone', direction.url, cloneDir]);
      }
    }
    
    await this.feishuNotifier.sendTextMessage(
      `📦 软件集成请求已记录: ${direction.title}\nURL: ${direction.url || 'N/A'}`
    );
  }

  async _applyOptimization(direction) {
    console.log(`[EvolutionScheduler] Applying optimization: ${direction.title}`);
    
    await this.feishuNotifier.sendTextMessage(
      `⚡ 优化方案已记录: ${direction.title}\n描述: ${direction.description}`
    );
  }

  async _restorePendingDirections() {
    const pending = await this.checkpointManager.getDirections('pending');
    this.directionsQueue = pending;
    console.log(`[EvolutionScheduler] Restored ${pending.length} pending directions`);
  }

  getStatus() {
    return {
      isRunning: this.isRunning,
      queueSize: this.directionsQueue.length,
      lastDiscoveryTime: this.lastDiscoveryTime,
      checkpointStats: this.checkpointManager?.getStats(),
      autoResearchStatus: this.autoResearchEngine.getStatus(),
      activeSandboxProcesses: this.sandboxManager?.getActiveProcesses() || []
    };
  }

  async handlePollerCommand(command, msg) {
    console.log(`[EvolutionScheduler] Handling command: ${command.action}`);
    
    switch (command.action) {
      case 'approve':
        if (command.directionId) {
          const result = await this.handleApproval(command.directionId, true);
          await this.feishuNotifier.sendTextMessage(`✅ 已批准: ${command.directionId}`);
          return result;
        } else {
          const pending = await this.checkpointManager.getDirections('pending');
          if (pending.length > 0) {
            const first = pending[0];
            await this.handleApproval(first.id, true);
            await this.feishuNotifier.sendTextMessage(`✅ 已批准: ${first.title}`);
          } else {
            await this.feishuNotifier.sendTextMessage('没有待审批的方向');
          }
        }
        break;
        
      case 'reject':
        if (command.directionId) {
          const result = await this.handleApproval(command.directionId, false);
          await this.feishuNotifier.sendTextMessage(`❌ 已拒绝: ${command.directionId}`);
          return result;
        } else {
          const pending = await this.checkpointManager.getDirections('pending');
          if (pending.length > 0) {
            const first = pending[0];
            await this.handleApproval(first.id, false);
            await this.feishuNotifier.sendTextMessage(`❌ 已拒绝: ${first.title}`);
          } else {
            await this.feishuNotifier.sendTextMessage('没有待审批的方向');
          }
        }
        break;
        
      case 'status':
        const status = this.getStatus();
        const pending = await this.checkpointManager.getDirections('pending');
        await this.feishuNotifier.sendTextMessage(
          `📊 进化系统状态\n` +
          `运行中: ${status.isRunning ? '是' : '否'}\n` +
          `待审批: ${pending.length} 个\n` +
          `队列大小: ${status.queueSize}\n` +
          `上次发现: ${status.lastDiscoveryTime || '无'}`
        );
        break;
        
      case 'help':
        await this.feishuNotifier.sendTextMessage(
          `📖 进化系统命令帮助\n\n` +
          `批准 [ID] - 批准指定方向\n` +
          `拒绝 [ID] - 拒绝指定方向\n` +
          `状态 - 查看系统状态\n` +
          `帮助 - 显示此帮助`
        );
        break;
    }
  }

  stop() {
    for (const job of this.cronJobs) {
      job.stop();
    }
    this.cronJobs = [];
    
    this.checkpointManager?.close();
    this.sandboxManager?.close();
    
    console.log('[EvolutionScheduler] Stopped');
  }
}

module.exports = { EvolutionScheduler };
