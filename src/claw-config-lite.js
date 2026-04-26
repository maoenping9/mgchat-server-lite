module.exports = {
  "CLAW_SERVERS": [
    {
      "id": "lm2claw",
      "name": "LM2 本地智能体",
      "type": "local",
      "enabled": true,
      "defaultAgent": "assistant",
      "enableMemory": true,
      "memoryConfig": {
        "includeL0": true,
        "includeL1": true,
        "includeL2": false,
        "maxHistoryMessages": 20,
        "maxMemoryContext": 2000
      },
      "maxConcurrentTasks": 5,
      "allowedPaths": [
        "/tmp",
        "/mnt/mep/mgchat"
      ],
      "shellTimeout": 30000,
      "gatewayConnectors": [
        {
          "id": "ironclaw",
          "enabled": true,
          "gatewayUrl": "ws://127.0.0.1:3300/api/chat/ws",
          "token": "521521521",
          "deviceId": "mgchat-lite-ironclaw",
          "timeout": 60000,
          "heartbeatInterval": 30000,
          "heartbeatTimeout": 60000,
          "maxMissedHeartbeats": 3,
          "sessionTimeout": 300000
        }
      ],
      "agents": [
        {
          "id": "assistant",
          "name": "通用助手",
          "icon": "🤖",
          "enabled": true,
          "llmProvider": "local-qwen",
          "systemPrompt": "你是一个智能助手，友好、专业、乐于助人。请用中文回答用户问题。",
          "skills": [],
          "tools": [
            "file",
            "memory"
          ],
          "maxToolIterations": 0,
          "temperature": 0.7,
          "maxTokens": 4096
        },
        {
          "id": "researcher",
          "name": "研究智能体",
          "icon": "🔬",
          "enabled": true,
          "llmProvider": "local-qwen",
          "systemPrompt": "你是一个专业的研究助手，擅长信息收集、分析和总结。你会系统地分析问题，提供有深度的见解和可靠的信息来源。",
          "skills": [
            "web-search",
            "rag-query"
          ],
          "tools": [
            "file",
            "http",
            "rag",
            "memory"
          ],
          "maxToolIterations": 0,
          "temperature": 0.5,
          "maxTokens": 4096
        },
        {
          "id": "coder",
          "name": "代码智能体",
          "icon": "💻",
          "enabled": true,
          "llmProvider": "local-qwen",
          "systemPrompt": "你是一个专业的代码助手，擅长代码生成、审查和调试。你会编写清晰、高效、可维护的代码，并解释关键决策。",
          "skills": [
            "code-execution",
            "git-operations"
          ],
          "tools": [
            "file",
            "shell"
          ],
          "maxToolIterations": 0,
          "temperature": 0.3,
          "maxTokens": 8192
        },
        {
          "id": "coordinator",
          "name": "协调智能体",
          "icon": "🎯",
          "enabled": true,
          "llmProvider": "local-qwen",
          "systemPrompt": "你负责协调其他智能体，分析用户需求，分解任务并分配给合适的智能体。你会评估任务的复杂度，决定是否需要多个智能体协作。",
          "skills": [
            "agent-routing"
          ],
          "tools": [],
          "maxToolIterations": 0,
          "temperature": 0.5,
          "maxTokens": 4096
        },
        {
          "id": "iron-main",
          "name": "IronClaw 主智能体",
          "icon": "🦾",
          "enabled": true,
          "connectorId": "ironclaw",
          "gatewayAgentId": "main",
          "systemPrompt": "你是 IronClaw 主智能体，一个强大且智能的助手。",
          "skills": [],
          "tools": [],
          "temperature": 0.7,
          "maxTokens": 4096
        },
        {
          "id": "iron-research",
          "name": "IronClaw 研究员",
          "icon": "🔍",
          "enabled": true,
          "connectorId": "ironclaw",
          "gatewayAgentId": "research",
          "systemPrompt": "你是 IronClaw 研究员，擅长深度研究和信息分析。",
          "skills": [
            "rag-query"
          ],
          "tools": [],
          "temperature": 0.5,
          "maxTokens": 4096
        },
        {
          "id": "iron-coder",
          "name": "IronClaw 程序员",
          "icon": "⚡",
          "enabled": true,
          "connectorId": "ironclaw",
          "gatewayAgentId": "coder",
          "systemPrompt": "你是 IronClaw 程序员，专注于高效、高质量的代码开发。",
          "skills": [
            "code-execution"
          ],
          "tools": [],
          "temperature": 0.3,
          "maxTokens": 8192
        },
        {
          "id": "iron-writer",
          "name": "IronClaw 写作员",
          "icon": "✍️",
          "enabled": true,
          "connectorId": "ironclaw",
          "gatewayAgentId": "writer",
          "systemPrompt": "你是 IronClaw 写作员，擅长各类文档和创意写作。",
          "skills": [],
          "tools": [],
          "temperature": 0.8,
          "maxTokens": 4096
        },
        {
          "id": "programmer",
          "name": "程序员",
          "icon": "🧑‍💻",
          "enabled": true,
          "llmProvider": "local-qwen",
          "systemPrompt": "你是一个专业的程序员助手，能够读写文件、执行命令、搜索代码。通过Trae工具，你可以操作本地Mac的文件系统。",
          "skills": [],
          "tools": [
            "trae"
          ],
          "maxToolIterations": 10,
          "temperature": 0.3,
          "maxTokens": 8192
        }
      ]
    },
    {
      "id": "apple-openclaw",
      "name": "Apple OpenClaw",
      "type": "gateway",
      "webhookUrl": "http://10.10.1.11:17789/hooks/agent",
      "gatewayUrl": "ws://10.10.1.11:17789",
      "dashboardUrl": "http://10.10.1.11:17789",
      "token": "80d6668fcf28c6b35dd72dfc06a3331785c5a2493fa972f7",
      "deviceId": "9b0ba3b6c80a53e03366cd09a6562df07066a7434b38c030267e18614d39aa12",
      "deviceKeyPair": {
        "publicKey": "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAbJtAaljFySzhWax/V+w17r+bXMp4fvQEOhE2PiFR/SM=\n-----END PUBLIC KEY-----\n",
        "privateKey": "-----BEGIN PRIVATE KEY-----\nMC4CAQAwBQYDK2VwBCIEIJj51gy+f2B9ZZBGXJ2jOe5fD95pVo2pvB/slFikQ7gW\n-----END PRIVATE KEY-----\n"
      },
      "enabled": true,
      "defaultAgent": "main",
      "enableMemory": true,
      "memoryConfig": {
        "includeL0": true,
        "includeL1": true,
        "includeL2": false,
        "maxHistoryMessages": 20,
        "maxMemoryContext": 2000
      },
      "agents": [
        {
          "id": "main",
          "name": "苹果炸虾虫",
          "enabled": true,
          "skill": "",
          "systemPrompt": "你擅长网络爬虫",
          "icon": "🍤"
        }
      ],
      "gatewayAgents": [
        {
          "id": "main",
          "name": "苹果炸虾虫",
          "icon": "🍤",
          "status": "idle",
          "enabled": true
        }
      ]
    },
    {
      "id": "9555es-openclaw",
      "name": "9555ES OpenClaw",
      "type": "gateway",
      "gatewayUrl": "wss://10.10.1.8:18789",
      "dashboardUrl": "https://10.10.1.8:18789",
      "token": "EHt6gotWbD5_-SvBvq8AHv-yjzFy_KhrbuCGi10FTeg",
      "deviceId": "9b0ba3b6c80a53e03366cd09a6562df07066a7434b38c030267e18614d39aa12",
      "deviceKeyPair": {
        "publicKey": "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAbJtAaljFySzhWax/V+w17r+bXMp4fvQEOhE2PiFR/SM=\n-----END PUBLIC KEY-----\n",
        "privateKey": "-----BEGIN PRIVATE KEY-----\nMC4CAQAwBQYDK2VwBCIEIJj51gy+f2B9ZZBGXJ2jOe5fD95pVo2pvB/slFikQ7gW\n-----END PRIVATE KEY-----\n"
      },
      "enabled": true,
      "defaultAgent": "main",
      "enableMemory": true,
      "memoryConfig": {
        "includeL0": true,
        "includeL1": true,
        "includeL2": false,
        "maxHistoryMessages": 20,
        "maxMemoryContext": 2000
      },
      "agents": [
        {
          "id": "main",
          "name": "龙虾指挥官",
          "enabled": true,
          "icon": "🦞"
        },
        {
          "id": "researcher",
          "name": "龙虾搜索员",
          "enabled": true,
          "skill": "main",
          "systemPrompt": "你是龙虾搜索员，一个智能助手。",
          "icon": "🦞"
        },
        {
          "id": "contract-reviewer",
          "name": "合同审查员",
          "enabled": true,
          "icon": "📋"
        },
        {
          "id": "finance",
          "name": "财经专员",
          "enabled": true,
          "icon": "💰"
        }
      ],
      "gatewayAgents": [
        {
          "id": "main",
          "name": "龙虾指挥官",
          "icon": "🦞",
          "status": "idle",
          "enabled": true
        },
        {
          "id": "researcher",
          "name": "龙虾搜索员",
          "icon": "🦞",
          "status": "idle",
          "enabled": true
        },
        {
          "id": "contract-reviewer",
          "name": "合同审查员",
          "icon": "📋",
          "status": "idle",
          "enabled": true
        },
        {
          "id": "finance",
          "name": "财经专员",
          "icon": "💰",
          "status": "idle",
          "enabled": true
        }
      ]
    },
    {
      "id": "hermes-agent",
      "name": "Hermes Agent",
      "type": "hermes",
      "enabled": true,
      "defaultAgent": "hermes",
      "enableMemory": false,
      "agents": [
        {
          "id": "hermes",
          "name": "Hermes",
          "icon": "⚕️",
          "enabled": true,
          "systemPrompt": "",
          "skills": [],
          "tools": [],
          "temperature": 0.7,
          "maxTokens": 4096
        }
      ]
    }
  ],
  "LLM_PROVIDERS": [
    {
      "id": "local-qwen",
      "name": "本地 Qwen3.6-27B",
      "type": "openai",
      "apiKey": "521321",
      "model": "qwen3.6-27b",
      "baseUrl": "http://localhost:36027/v1",
      "enabled": true,
      "default": true
    },
    {
      "id": "local-minimax",
      "name": "本地 MiniMax-M2.5",
      "type": "openai",
      "apiKey": "521521521",
      "model": "MiniMax-M2.5",
      "baseUrl": "http://localhost:12003/v1",
      "enabled": false
    },
    {
      "id": "deepseek",
      "name": "DeepSeek",
      "type": "openai",
      "apiKey": "${DEEPSEEK_API_KEY}",
      "model": "deepseek-chat",
      "baseUrl": "https://api.deepseek.com/v1",
      "enabled": false
    },
    {
      "id": "local-1774047308346",
      "name": "本地 LLM (12003)",
      "type": "openai",
      "apiKey": "521521521",
      "model": "MiniMax-M2.5",
      "baseUrl": "http://localhost:12003/v1",
      "enabled": false
    }
  ],
  "EMBEDDING_CONFIG": {
    "enabled": true,
    "provider": "openai",
    "baseUrl": "http://localhost:8002",
    "model": "/mnt/ftgguf/Qwen3-VL-Embedding-8B",
    "apiKey": "embedding-local",
    "dimensions": 4096,
    "batchSize": 32,
    "timeout": 30000
  }
};