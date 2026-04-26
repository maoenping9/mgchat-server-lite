module.exports = {
  approval: {
    times: ['07:00', '18:00'],
    timezone: 'Asia/Shanghai',
    reminderMinutes: 30
  },
  
  discovery: {
    github: {
      enabled: true,
      trendingUrl: 'https://github.com/trending',
      topics: ['ai', 'llm', 'agent', 'automation', 'developer-tools'],
      maxResults: 10,
      cacheHours: 6
    },
    news: {
      enabled: true,
      clawfeedUrl: process.env.CLAWFEED_URL || 'http://localhost:8767',
      maxResults: 20,
      refreshIntervalMinutes: 30
    },
    userSpecified: {
      enabled: true,
      keywords: []
    }
  },
  
  classification: {
    categories: [
      {
        id: 'new_agent',
        name: '新智能体',
        description: '创建新的智能体角色或能力',
        icon: '🤖',
        priority: 1
      },
      {
        id: 'new_software',
        name: '新软件',
        description: '集成或开发新的软件工具',
        icon: '📦',
        priority: 2
      },
      {
        id: 'optimization',
        name: '优化方案',
        description: '改进现有系统性能或功能',
        icon: '⚡',
        priority: 3
      },
      {
        id: 'article',
        name: '文章',
        description: '技术文章或研究报告',
        icon: '📄',
        priority: 4
      },
      {
        id: 'experiment',
        name: '实验',
        description: 'AI模型训练或技术实验',
        icon: '🧪',
        priority: 5
      }
    ],
    defaultCategory: 'article',
    autoClassify: true
  },
  
  gpu: {
    enabled: process.env.CUDA_VISIBLE_DEVICES !== undefined || true,
    deviceId: process.env.CUDA_VISIBLE_DEVICES || '1',
    autoresearchPath: './autoresearch',
    timeBudget: 300,
    maxExperimentsPerDay: 1,
    baselineValBpb: 1.0,
    modelConfig: {
      depth: 8,
      aspectRatio: 64,
      headDim: 128,
      windowPattern: 'SSSL',
      deviceBatchSize: 128,
      totalBatchSize: 524288
    }
  },
  
  feishu: {
    enabled: true,
    webhookUrl: 'https://open.feishu.cn/open-apis/bot/v2/hook/29f18543-dcc3-497f-b5db-74af501ef773',
    appId: 'cli_a9f71ed02ef8dcd5',
    appSecret: 'fWfgO9JRKvLWxfDyswtmvg6Zo8jHPBpr',
    approvalUserId: process.env.FEISHU_APPROVAL_USER_ID || 'oc_ad277e833195e9780db7a62047d6b2a5',
    messageTypes: {
      evolution_report: true,
      approval_request: true,
      experiment_result: true,
      error_alert: true
    },
    cardTemplates: {
      evolutionReport: {
        headerColor: 'blue',
        showTimestamp: true,
        showCategory: true
      },
      approvalRequest: {
        headerColor: 'orange',
        showActions: true,
        timeoutMinutes: 60
      }
    }
  },
  
  checkpoint: {
    dbPath: './data/evolution/checkpoints.db',
    autoSaveInterval: 60000,
    maxCheckpoints: 100,
    retentionDays: 30
  },
  
  sandbox: {
    enabled: true,
    timeout: 300000,
    maxMemoryMB: 512,
    allowedCommands: ['npm', 'git', 'python3', 'uv'],
    restrictedPaths: ['/etc', '/root', '/home'],
    workDir: './data/evolution/sandbox'
  },
  
  agentGeneration: {
    outputDir: './src/evolution/agents',
    templateDir: './src/evolution/templates',
    autoRegister: true,
    defaultProvider: 'local-minimax',
    defaultTools: ['file', 'memory']
  },
  
  evolution: {
    enabled: process.env.EVOLUTION_ENABLED === 'true' || true,
    maxQueueSize: 50,
    batchSize: 10,
    retryAttempts: 3,
    retryDelayMs: 5000
  }
};
