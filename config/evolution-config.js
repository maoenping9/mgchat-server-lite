module.exports = {
  evolution: {
    enabled: process.env.EVOLUTION_ENABLED !== 'false',
    
    autoFix: {
      enabled: true,
      maxAttempts: 3,
      cooldownMinutes: 60,
      minFailures: 2
    },
    
    autoImprove: {
      enabled: true,
      minExecutions: 10,
      minSuccessRate: 0.8,
      cooldownMinutes: 120
    },
    
    autoLearn: {
      enabled: true,
      minExecutions: 20,
      patternThreshold: 0.7
    },
    
    qualityMonitor: {
      checkIntervalMinutes: 60,
      lowQualityThreshold: 0.5,
      highQualityThreshold: 0.9,
      minExecutionsForAlert: 5
    }
  },
  
  llm: {
    provider: 'openai',
    baseUrl: process.env.OPENAI_BASE_URL || 'http://localhost:36027/v1',
    apiKey: process.env.OPENAI_API_KEY || '521321',
    model: process.env.OPENAI_MODEL_NAME || 'qwen3.6-27b'
  }
};
