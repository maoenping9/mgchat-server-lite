module.exports = {
  "CLAW_SERVERS": [
    {
      "id": "hermes",
      "name": "Hermes AI 助手",
      "type": "hermes",
      "enabled": true,
      "url": "http://localhost:36028/v1",
      "apiKey": "521321",
      "model": "qwen3.6-27b",
      "defaultAgent": "assistant",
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
          "id": "assistant",
          "name": "通用助手",
          "icon": "🤖",
          "enabled": true,
          "systemPrompt": "你是一个智能助手，友好、专业、乐于助人。请用中文回答用户问题。",
          "skills": [],
          "tools": ["web-search", "mirothinker", "qcc-company"],
          "maxToolIterations": 5,
          "temperature": 0.7,
          "maxTokens": 4096
        },
        {
          "id": "researcher",
          "name": "研究助手",
          "icon": "🔬",
          "enabled": true,
          "systemPrompt": "你是一个专业的研究助手，擅长信息收集、分析和总结。你会系统地分析问题，提供有深度的见解。",
          "skills": ["web-search", "rag-query"],
          "tools": ["web-search", "mirothinker", "qcc-company", "qcc-risk"],
          "maxToolIterations": 10,
          "temperature": 0.5,
          "maxTokens": 8192
        }
      ]
    },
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
        "/mnt/workdata"
      ],
      "shellTimeout": 30000,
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
          "id": "programmer",
          "name": "程序员",
          "icon": "🧑‍💻",
          "enabled": true,
          "llmProvider": "local-qwen",
          "systemPrompt": "你是一个专业的程序员助手，能够读写文件、执行命令、搜索代码。通过Trae工具，你可以操作本地文件系统。",
          "skills": [],
          "tools": [
            "trae"
          ],
          "maxToolIterations": 10,
          "temperature": 0.3,
          "maxTokens": 8192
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
      "baseUrl": "http://localhost:36028/v1",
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