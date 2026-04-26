/**
 * MiroThinker Integration Configuration
 */

module.exports = {
    service: {
        baseUrl: process.env.MIROTHINKER_URL || 'http://localhost:8081',
        timeout: 300000,
        retryCount: 3,
        healthCheckInterval: 60000
    },

    routing: {
        deepResearchKeywords: [
            '深度研究', '详细分析', '全面调查', '深入研究',
            '多方面', '综合分析', '系统性', '全面了解',
            'deep research', 'comprehensive analysis', 'thorough investigation',
            '调研', '探究', '全面了解', '深入研究'
        ],
        longQueryThreshold: 200,
        multipleQuestionThreshold: 2,
        forceDeepResearch: false
    },

    context: {
        keepToolResult: -1,
        compressLimit: 4000,
        maxToolIterations: 0,
        maxMessageLength: 100000
    },

    deepResearch: {
        maxTurns: 100,
        toolBlacklist: [],
        generateSummary: true,
        saveToVK: true,
        saveFindingsToL2: true,
        maxFindings: 5
    },

    memory: {
        enableCrossClawSharing: true,
        l1SummaryThreshold: 10,
        l2KnowledgeTypes: ['deep_research_finding', 'user_preference', 'fact']
    },

    logging: {
        logDir: 'logs/mirothinker',
        logLevel: 'info',
        logToolCalls: true,
        logTokenUsage: true
    }
};
