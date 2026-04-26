const { v4: uuidv4 } = require('uuid');
const { LLMProviderFactory } = require('./llm-providers');
const { IntentRouter } = require('./intent-router');
const { TaskScheduler } = require('./task-scheduler');
const { SafetyLayer } = require('./safety-layer');
const { ToolRegistry } = require('./tool-registry');
const { ToolExecutor } = require('./tool-executor');
const { GatewayClawConnector } = require('./gateway-claw-connector');
const { MiroThinkerClient, analyzeTaskType } = require('./mirothinker-client');
const { UnifiedContextManager } = require('./unified-context-manager');
const { DeepResearchHandler } = require('./deep-research-handler');
const { initializeEvolutionSystem, getScheduler } = require('./evolution');
const miroConfig = require('../config/mirothinker');

class LocalClawHandler {
  constructor(config, skillsManager, memoryClient, ragClient, llmProviders) {
    this.clawId = 'lm2claw';
    this.config = config;
    this.agents = config.agents || [];
    this.skillsManager = skillsManager;
    this.memoryClient = memoryClient;
    this.ragClient = ragClient;
    this.llmProviders = llmProviders || [];
    
    // === IronClaw 核心组件 ===
    this.router = new IntentRouter();
    this.scheduler = new TaskScheduler({
      maxConcurrent: config.maxConcurrentTasks || 5
    });
    this.safetyLayer = new SafetyLayer();
    
    // === LLM Provider ===
    this.providerFactory = new LLMProviderFactory();
    
    // === 工具系统 ===
    this.toolRegistry = new ToolRegistry(skillsManager, this.safetyLayer, {
      allowedPaths: config.allowedPaths,
      shellTimeout: config.shellTimeout
    });
    this.toolRegistry.setRagClient(ragClient);
    this.toolRegistry.setMemoryClient(memoryClient);
    this.toolExecutor = new ToolExecutor(this.toolRegistry, this.safetyLayer);
    
    // === Gateway 连接器 ===
    this.gatewayConnectors = new Map();
    
    // === 统一上下文管理器（VK + MiroThinker）===
    if (memoryClient) {
      this.unifiedContextManager = new UnifiedContextManager(memoryClient, miroConfig.context);
    } else {
      this.unifiedContextManager = null;
    }
    
    // === MiroThinker 深度研究客户端 ===
    this.miroClient = null;
    this.deepResearchHandler = null;
    if (miroConfig.service.baseUrl) {
      this.miroClient = new MiroThinkerClient(miroConfig.service.baseUrl);
      this.deepResearchHandler = new DeepResearchHandler({
        mirothinkerUrl: miroConfig.service.baseUrl,
        maxTurns: miroConfig.deepResearch.maxTurns,
        toolBlacklist: miroConfig.deepResearch.toolBlacklist,
        keepToolResult: miroConfig.context.keepToolResult,
        compressLimit: miroConfig.context.compressLimit,
        vkClient: memoryClient
      });
    }
    
    // === 状态管理 ===
    this.conversations = new Map();
    this.activeRequests = new Map();
    
    this._initializeProviders();
    this._initializeGatewayConnectors();
    this._initializeEvolutionSystem();
  }

  async _initializeEvolutionSystem() {
    try {
      await initializeEvolutionSystem();
      console.log('[LM2Claw] Evolution system initialized');
    } catch (error) {
      console.warn('[LM2Claw] Failed to initialize evolution system:', error.message);
    }
  }

  _initializeProviders() {
    this.providerFactory.registerProviders(this.llmProviders);
    console.log(`[LM2Claw] Initialized ${this.providerFactory.getAllProviders().length} LLM providers`);
  }

  _initializeGatewayConnectors() {
    const gatewayConfigs = this.config.gatewayConnectors || [];
    
    for (const gwConfig of gatewayConfigs) {
      if (gwConfig.enabled === false) continue;
      
      const connector = new GatewayClawConnector(gwConfig, (evt) => {
        this._handleGatewayEvent(gwConfig.id, evt);
      });
      
      this.gatewayConnectors.set(gwConfig.id, connector);
      console.log(`[LM2Claw] Gateway connector initialized: ${gwConfig.id}`);
    }
  }

  _handleGatewayEvent(connectorId, evt) {
    if (evt.event === 'health') {
      console.log(`[LM2Claw] Gateway ${connectorId} health update`);
    }
  }

  // === Agent Loop 核心 ===
  async processMessage(message, context = {}, options = {}) {
    // 1. 安全验证
    const validation = this.safetyLayer.validateInput(message);
    if (!validation.safe) {
      console.warn(`[LM2Claw] Input validation failed:`, validation);
      if (validation.injection.detected) {
        return {
          success: false,
          error: 'Potential prompt injection detected',
          content: '您的消息包含不允许的内容，请重新表述。'
        };
      }
    }

    // 2. 意图路由
    const route = this.router.route(message);
    
    // 3. 根据路由分发
    switch (route.type) {
      case 'command':
        return this._handleCommand(message, context, options, route);
      case 'task':
        return this._handleTask(message, context, options);
      case 'query':
        return this._handleQuery(message, context, options);
      default:
        return this._handleChat(message, context, options);
    }
  }

  async _handleChat(message, context, options) {
    const agentId = context.agentId || this.config.defaultAgent;
    return this.callAgent(agentId, message, context, options);
  }

  async _handleCommand(message, context, options, route) {
    const match = message.match(/^\/(\w+)\s*(.*)/);
    if (!match) {
      return { success: false, error: 'Invalid command format' };
    }
    
    const [, cmd, args] = match;
    
    switch (cmd) {
      case 'help':
        return {
          success: true,
          content: this._getHelpText()
        };
      case 'status':
        return {
          success: true,
          content: JSON.stringify(this.getStatus(), null, 2)
        };
      case 'tools':
        return {
          success: true,
          content: JSON.stringify(this.toolRegistry.listTools(), null, 2)
        };
      case 'agents':
        return {
          success: true,
          content: JSON.stringify(this.getAllAgents(), null, 2)
        };
      case 'evolution':
        return this._handleEvolutionCommand(args);
      case 'direction':
        return this._handleDirectionCommand(args);
      default:
        return {
          success: false,
          error: `Unknown command: /${cmd}`
        };
    }
  }

  async _handleEvolutionCommand(args) {
    const scheduler = getScheduler();
    if (!scheduler) {
      return { success: false, error: 'Evolution system not initialized' };
    }

    const subCmd = args.split(' ')[0];
    
    switch (subCmd) {
      case 'status':
        return { success: true, content: JSON.stringify(scheduler.getStatus(), null, 2) };
      case 'discover':
        await scheduler._runDiscovery();
        return { success: true, content: 'Discovery triggered' };
      case 'experiment':
        await scheduler._runExperiment();
        return { success: true, content: 'Experiment triggered' };
      default:
        return {
          success: true,
          content: `Evolution commands:
/evolution status - Show evolution system status
/evolution discover - Trigger discovery manually
/evolution experiment - Trigger experiment manually
/direction <title> - Add user-specified evolution direction`
        };
    }
  }

  async _handleDirectionCommand(args) {
    const scheduler = getScheduler();
    if (!scheduler) {
      return { success: false, error: 'Evolution system not initialized' };
    }

    if (!args.trim()) {
      return { success: false, error: 'Please specify a direction title' };
    }

    const direction = await scheduler.handleUserDirection({ title: args.trim() });
    return { success: true, content: `Direction added: ${direction.title}` };
  }

  _getHelpText() {
    return `LM2Claw 帮助

命令:
/help - 显示帮助
/status - 显示状态
/tools - 列出可用工具
/agents - 列出智能体
/evolution - 进化系统命令
/direction <title> - 添加进化方向

可用智能体:
${this.getAllAgents().map(a => `- ${a.id}: ${a.name}`).join('\n')}
`;
  }

  async _handleTask(message, context, options) {
    const taskId = await this.scheduler.schedule(async () => {
      return this._handleChat(message, context, options);
    }, { priority: options.priority || 0 });
    
    return { success: true, taskId, message: 'Task scheduled' };
  }

  async _handleQuery(message, context, options) {
    if (this.ragClient) {
      try {
        const ragResult = await this.ragClient.query(message);
        context.ragContext = ragResult?.context;
      } catch (err) {
        console.warn(`[LM2Claw] RAG query failed:`, err.message);
      }
    }
    return this._handleChat(message, context, options);
  }

  // === Agent 调用 ===
  async callAgent(agentId, message, context = {}, options = {}) {
    const agent = this.getAgent(agentId);
    if (!agent) {
      throw new Error(`Agent not found: ${agentId}`);
    }

    if (agent.enabled === false) {
      throw new Error(`Agent is disabled: ${agentId}`);
    }

    const requestId = uuidv4();
    const startTime = Date.now();

    try {
      let response;

      // 检查是否需要深度研究
      const taskType = analyzeTaskType(message, miroConfig.routing);
      if (taskType === 'deep_research' && this.deepResearchHandler) {
        console.log(`[LM2Claw] Routing to deep research handler for: ${message.substring(0, 50)}...`);
        response = await this._callDeepResearch(agent, message, context, options);
      } else if (agent.connectorId && this.gatewayConnectors.has(agent.connectorId)) {
        // Gateway 连接器调用
        response = await this._callGateway(agent, message, context, options);
      } else {
        // 本地 LLM Provider 调用
        response = await this._callLocal(agent, message, context, options);
      }

      const duration = Date.now() - startTime;

      // 输出安全验证
      if (response.content) {
        const outputValidation = this.safetyLayer.validateOutput(response.content);
        if (!outputValidation.safe) {
          console.warn(`[LM2Claw] Output contains potential leaks, redacting`);
          response.content = outputValidation.redacted;
        }
      }

      return {
        success: true,
        content: response.content,
        agentId,
        clawId: this.clawId,
        model: response.model,
        usage: response.usage,
        duration,
        requestId,
        taskType: taskType
      };
    } catch (error) {
      console.error(`[LM2Claw] Error calling agent ${agentId}:`, error.message);
      throw error;
    }
  }

  async _callDeepResearch(agent, message, context, options) {
    if (!this.deepResearchHandler) {
      throw new Error('Deep research handler not available');
    }

    const researchContext = {
      agentId: context.agentId || agent.id,
      sessionId: context.sessionId,
      clawId: this.clawId,
      userId: context.userId
    };

    const result = await this.deepResearchHandler.execute(message, researchContext, {
      turnStart: async (data) => {
        if (options.onEvent) {
          options.onEvent({ type: 'turn_start', ...data });
        }
      },
      toolCall: async (data) => {
        if (options.onEvent) {
          options.onEvent({ type: 'tool_call', ...data });
        }
      },
      toolResult: async (data) => {
        if (options.onEvent) {
          options.onEvent({ type: 'tool_result', ...data });
        }
      },
      complete: async (data) => {
        if (options.onEvent) {
          options.onEvent({ type: 'research_complete', ...data });
        }
      },
      error: async (data) => {
        if (options.onEvent) {
          options.onEvent({ type: 'error', ...data });
        }
      }
    });

    return {
      content: result.content,
      model: 'mirothinker',
      usage: { total_tokens: 0 },
      toolHistory: result.toolHistory,
      turns: result.turns,
      summary: result.summary
    };
  }

  async _callLocal(agent, message, context, options) {
    const provider = this.providerFactory.getProvider(agent.llmProvider);
    if (!provider) {
      throw new Error(`LLM Provider not found: ${agent.llmProvider}`);
    }

    const systemPrompt = await this._buildSystemPrompt(agent, context);
    const messages = this._buildMessages(systemPrompt, context.history, message);
    
    const chatOptions = {
      messages,
      temperature: agent.temperature || 0.7,
      max_tokens: agent.maxTokens || 4096,
      model: agent.model
    };

    // 检查是否需要工具调用
    if (agent.tools && agent.tools.length > 0) {
      return this._executeWithTools(agent, message, context, options, provider, chatOptions);
    }

    if (options.stream && options.onChunk) {
      return provider.stream(chatOptions, options.onChunk);
    } else {
      return provider.chat(chatOptions);
    }
  }

  async _callGateway(agent, message, context, options) {
    const connector = this.gatewayConnectors.get(agent.connectorId);
    if (!connector || !connector.isAvailable()) {
      throw new Error(`Gateway connector ${agent.connectorId} not available`);
    }

    // 构建增强消息
    let enhancedMessage = message;
    
    if (this.skillsManager && agent.skills?.length > 0) {
      const skillPrompt = await this._buildSkillPrompt(agent.skills);
      if (skillPrompt) {
        enhancedMessage = skillPrompt + '\n\n用户消息：' + message;
      }
    }

    // 构建记忆上下文
    let memoryContext = null;
    if (this.memoryClient && context.conversationId) {
      memoryContext = await this._buildMemoryContext(context.conversationId);
    }

    return connector.sendAgentMessage({
      message: enhancedMessage,
      agentId: agent.gatewayAgentId || 'main',
      memory: memoryContext,
      onChunk: options.onChunk
    });
  }

  async _executeWithTools(agent, message, context, options, provider, chatOptions) {
    const maxIterations = agent.maxToolIterations ?? 5;
    const unlimited = maxIterations <= 0;
    let iteration = 0;
    let currentMessages = [...chatOptions.messages];
    let toolResults = [];
    
    while (unlimited || iteration < maxIterations) {
      iteration++;
      
      // 调用 LLM
      let response;
      if (options.stream && options.onChunk) {
        response = await provider.stream({ ...chatOptions, messages: currentMessages }, options.onChunk);
      } else {
        response = await provider.chat({ ...chatOptions, messages: currentMessages });
      }
      
      // 解析工具调用
      const toolCalls = this.toolExecutor.parseToolCalls(response.content);
      
      // 检查是否有工具调用
      if (!toolCalls || toolCalls.length === 0) {
        return {
          content: response.content,
          toolResults,
          model: response.model,
          usage: response.usage
        };
      }
      
      // 执行工具调用
      for (const toolCall of toolCalls) {
        const result = await this.toolExecutor.execute(toolCall, context);
        toolResults.push({
          tool: toolCall.name,
          success: result.success,
          result: result.success ? result.result : { error: result.error }
        });
        
        // 将工具结果添加到消息
        const toolResultStr = this.toolExecutor.wrapResultForLLM(result, toolCall.name);
        currentMessages.push({
          role: 'assistant',
          content: response.content
        });
        currentMessages.push({
          role: 'user',
          content: `工具执行结果:\n${toolResultStr}`
        });
      }
    }
    
    return {
      content: '达到最大工具调用次数，请继续您的请求。',
      toolResults,
      truncated: true
    };
  }

  async _buildMemoryContext(conversationId) {
    const context = { l0: null, l1: null, l2: null };
    
    if (this.memoryClient) {
      try {
        // L0: 最近对话历史
        context.l0 = await this.memoryClient.getRecentMessages(conversationId, 10);
        
        // L1: 会话摘要
        if (this.memoryClient.getSessionSummary) {
          context.l1 = await this.memoryClient.getSessionSummary(conversationId);
        }
        
        // L2: 知识库
        if (this.memoryClient.getKnowledgeBase) {
          context.l2 = await this.memoryClient.getKnowledgeBase(conversationId);
        }
      } catch (err) {
        console.warn(`[LM2Claw] Failed to build memory context:`, err.message);
      }
    }
    
    return context;
  }

  async _buildSystemPrompt(agent, context) {
    let systemPrompt = agent.systemPrompt || '你是一个智能助手。';

    if (this.skillsManager && agent.skills && agent.skills.length > 0) {
      const skillPrompt = await this._buildSkillPrompt(agent.skills);
      if (skillPrompt) {
        systemPrompt += '\n\n' + skillPrompt;
      }
    }

    if (context.ragContext && this.ragClient) {
      systemPrompt += '\n\n' + context.ragContext;
    }

    // 添加工具描述
    if (agent.tools && agent.tools.length > 0) {
      const tools = this._getAvailableTools(agent);
      if (tools.length > 0) {
        const toolDescriptions = tools.map(t => 
          `- ${t.name}: ${t.description}\n  Parameters: ${JSON.stringify(t.parameters)}`
        ).join('\n');
        
        systemPrompt += `

你可以使用以下工具：
${toolDescriptions}

要调用工具，请使用以下格式：
\`\`\`tool
{
  "name": "工具名称",
  "arguments": { ... }
}
\`\`\`
`;
      }
    }

    return systemPrompt;
  }

  _getAvailableTools(agent) {
    const tools = [];
    
    if (!agent.tools) return tools;
    
    if (agent.tools.includes('file')) {
      tools.push('file_read', 'file_write', 'file_list', 'file_delete', 'file_exists', 'file_mkdir');
    }
    if (agent.tools.includes('shell')) {
      tools.push('shell_exec');
    }
    if (agent.tools.includes('http')) {
      tools.push('http_request');
    }
    if (agent.tools.includes('rag')) {
      tools.push('rag_query');
    }
    if (agent.tools.includes('memory')) {
      tools.push('memory_save', 'memory_recall');
    }
    if (agent.tools.includes('skill')) {
      tools.push('skill_execute');
    }
    
    return tools.map(name => this.toolRegistry.getTool(name)).filter(Boolean);
  }

  async _buildSkillPrompt(skillIds) {
    const prompts = [];
    
    for (const skillId of skillIds) {
      try {
        if (this.skillsManager.getSkill) {
          const skill = await this.skillsManager.getSkill(skillId);
          if (skill && skill.prompt) {
            prompts.push(`【技能: ${skill.name}】\n${skill.prompt}`);
          }
        }
      } catch (error) {
        console.warn(`[LM2Claw] Failed to load skill ${skillId}:`, error.message);
      }
    }

    return prompts.join('\n\n');
  }

  _buildMessages(systemPrompt, history, userMessage) {
    const messages = [];
    
    messages.push({ role: 'system', content: systemPrompt });
    
    if (history && Array.isArray(history)) {
      for (const msg of history) {
        if (msg.role && msg.content) {
          messages.push({
            role: msg.role === 'assistant' ? 'assistant' : 'user',
            content: msg.content
          });
        }
      }
    }
    
    if (userMessage) {
      if (typeof userMessage === 'object' && userMessage.content) {
        messages.push({ role: 'user', ...userMessage });
      } else if (typeof userMessage === 'string') {
        messages.push({ role: 'user', content: userMessage });
      } else {
        messages.push({ role: 'user', content: userMessage });
      }
    }
    
    return messages;
  }

  // === 公共方法 ===
  getClawInfo() {
    return {
      id: this.clawId,
      name: this.config.name || 'LM2 本地智能体',
      type: 'local',
      enabled: true,
      agents: this.agents.map(a => ({
        id: a.id,
        name: a.name,
        icon: a.icon,
        enabled: a.enabled !== false
      }))
    };
  }

  getAgent(agentId) {
    return this.agents.find(a => a.id === agentId);
  }

  getAllAgents() {
    return this.agents.filter(a => a.enabled !== false);
  }

  async chat(params) {
    return this.processMessage(params.message, params, { stream: params.stream, onChunk: params.onChunk });
  }

  async streamChat(params, onChunk) {
    return this.chat({ ...params, stream: true, onChunk });
  }

  addAgent(agentConfig) {
    const existing = this.agents.find(a => a.id === agentConfig.id);
    if (existing) {
      throw new Error(`Agent already exists: ${agentConfig.id}`);
    }
    
    this.agents.push(agentConfig);
    console.log(`[LM2Claw] Added agent: ${agentConfig.id}`);
    return agentConfig;
  }

  updateAgent(agentId, updates) {
    const index = this.agents.findIndex(a => a.id === agentId);
    if (index === -1) {
      throw new Error(`Agent not found: ${agentId}`);
    }
    
    this.agents[index] = { ...this.agents[index], ...updates };
    console.log(`[LM2Claw] Updated agent: ${agentId}`);
    return this.agents[index];
  }

  removeAgent(agentId) {
    const index = this.agents.findIndex(a => a.id === agentId);
    if (index === -1) {
      return false;
    }
    
    this.agents.splice(index, 1);
    console.log(`[LM2Claw] Removed agent: ${agentId}`);
    return true;
  }

  reloadConfig(config, llmProviders) {
    this.config = config;
    this.agents = config.agents || [];
    this.llmProviders = llmProviders || this.llmProviders;
    
    this._initializeProviders();
    
    // 重新初始化 Gateway 连接器
    for (const [id, connector] of this.gatewayConnectors) {
      connector.stop();
    }
    this.gatewayConnectors.clear();
    this._initializeGatewayConnectors();
    
    console.log(`[LM2Claw] Config reloaded, ${this.agents.length} agents`);
  }

  getStatus() {
    return {
      clawId: this.clawId,
      type: 'local',
      agentsCount: this.agents.length,
      enabledAgents: this.agents.filter(a => a.enabled !== false).length,
      providersCount: this.providerFactory.getAllProviders().length,
      activeRequests: this.activeRequests.size,
      scheduler: this.scheduler.getStats(),
      toolExecutor: this.toolExecutor.getStats(),
      gatewayConnectors: Array.from(this.gatewayConnectors.entries()).map(([id, c]) => ({
        id,
        ...c.getStatus()
      }))
    };
  }

  stop() {
    for (const [id, connector] of this.gatewayConnectors) {
      connector.stop();
    }
    this.gatewayConnectors.clear();
    console.log(`[LM2Claw] Stopped`);
  }
}

module.exports = { LocalClawHandler };
