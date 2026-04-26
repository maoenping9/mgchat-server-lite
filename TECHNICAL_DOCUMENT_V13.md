# MGChat Server Lite V13 技术文档

## 文档版本信息
- **版本**: V13
- **更新日期**: 2026-03-11
- **服务端口**: 8015 (主服务), 8016 (代理服务), 9622 (OpenViking)

---

## 一、系统架构概览

### 1.1 整体架构

```
┌─────────────────────────────────────────────────────────────────┐
│                        MGChat Server Lite                        │
├─────────────────────────────────────────────────────────────────┤
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────────────────┐  │
│  │ HTTP Server │  │ WebSocket   │  │     API Routes          │  │
│  │   :8015     │  │   Server    │  │  /api/*                 │  │
│  └──────┬──────┘  └──────┬──────┘  └───────────┬─────────────┘  │
│         │                │                      │                │
│  ┌──────▼────────────────▼──────────────────────▼─────────────┐  │
│  │                    Core Modules                             │  │
│  │  ┌──────────────┐ ┌──────────────┐ ┌──────────────────────┐ │  │
│  │  │ GroupManager │ │ SkillsManager│ │ AgentStateManager    │ │  │
│  │  │    Lite      │ │    Lite      │ │       Lite           │ │  │
│  │  └──────────────┘ └──────────────┘ └──────────────────────┘ │  │
│  │  ┌──────────────┐ ┌──────────────┐ ┌──────────────────────┐ │  │
│  │  │ GatewayClient│ │OpenVikingClient│ │  ToolManager       │ │  │
│  │  └──────────────┘ └──────────────┘ └──────────────────────┘ │  │
│  │  ┌──────────────┐ ┌──────────────┐ ┌──────────────────────┐ │  │
│  │  │ CronScheduler│ │ AgentRouter  │ │ RAGClient           │ │  │
│  │  └──────────────┘ └──────────────┘ └──────────────────────┘ │  │
│  └─────────────────────────────────────────────────────────────┘  │
│                              │                                    │
│  ┌───────────────────────────▼────────────────────────────────┐  │
│  │                    Storage Layer                           │  │
│  │  ┌──────────────┐ ┌──────────────┐ ┌──────────────────────┐ │  │
│  │  │ SQLite Store │ │ File Storage │ │ OpenViking Memory    │ │  │
│  │  │   (状态)     │ │  (历史/文件) │ │    (VK记忆)          │ │  │
│  │  └──────────────┘ └──────────────┘ └──────────────────────┘ │  │
│  └─────────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────┘
                              │
┌─────────────────────────────▼───────────────────────────────────┐
│                    External Services                             │
│  ┌──────────────┐ ┌──────────────┐ ┌──────────────────────────┐ │
│  │ OpenViking   │ │   Ollama     │ │     RAG Service          │ │
│  │   :9622      │ │   :11434     │ │       :8020              │ │
│  └──────────────┘ └──────────────┘ └──────────────────────────┘ │
│  ┌──────────────┐ ┌──────────────┐                             │
│  │ Proxy Server │ │  Gateway     │                             │
│  │    :8016     │ │  (OpenClaw)  │                             │
│  └──────────────┘ └──────────────┘                             │
└─────────────────────────────────────────────────────────────────┘
```

### 1.2 技术栈

| 组件 | 技术选型 | 说明 |
|------|----------|------|
| 运行时 | Node.js 18+ | ES Module + CommonJS 混合 |
| HTTP服务 | Node.js http | 原生HTTP服务器 |
| WebSocket | ws 库 | WebSocket通信 |
| 数据库 | SQLite3 (better-sqlite3) | 轻量级持久化存储 |
| 向量存储 | OpenViking | 记忆和知识存储 |
| LLM | Ollama | 本地大模型推理 |
| 语音处理 | Whisper + FFmpeg | 语音转文字 |

---

## 二、核心模块详解

### 2.1 主服务器 (mgchat-server-lite.js)

**文件位置**: `/mnt/rsdata/mgchat/server-lite/src/mgchat-server-lite.js`

**主要职责**:
- HTTP API 服务 (端口 8015)
- WebSocket 实时通信
- 消息路由和处理
- 模块协调和生命周期管理

**关键配置**:
```javascript
const PORT = 8015;
const HOST = process.env.HOST || '0.0.0.0';
const DATA_PATH = process.env.DATA_PATH || '/mnt/rsdata/mgchat/storage-lite';
const HEARTBEAT_INTERVAL = 30000;
const HEARTBEAT_TIMEOUT = 60000;
```

**核心功能**:

1. **单例锁机制**
   - 使用 PID 文件防止多实例运行
   - 自动清理僵尸进程

2. **代理服务管理**
   - 自动启动/停止代理服务 (端口 8016)
   - 进程生命周期管理

3. **LRU缓存**
   - 聊天历史缓存 (最大1000条)
   - 自动淘汰策略

4. **客户端管理**
   - ClientManager 类管理所有连接
   - 支持浏览器客户端、Uni-AI客户端

### 2.2 Gateway客户端 (gateway-client.js)

**文件位置**: `/mnt/rsdata/mgchat/server-lite/src/gateway-client.js`

**主要职责**:
- 连接 OpenClaw/IronClaw Gateway
- 认证和心跳管理
- 消息收发和路由

**认证流程**:
```
1. WebSocket连接 -> 2. 收到challenge -> 3. 发送connect请求 -> 4. 认证成功
```

**关键特性**:
- 指数退避重连机制
- 方法白名单安全控制
- Tick心跳检测

### 2.3 OpenViking客户端 (openviking-client.js)

**文件位置**: `/mnt/rsdata/mgchat/server-lite/src/openviking-client.js`

**主要职责**:
- 调用 OpenViking Python API
- 记忆层级管理 (L0/L1/L2/L3)
- 会话和消息管理

**记忆层级说明**:

| 层级 | 名称 | 存储内容 | 持久性 |
|------|------|----------|--------|
| L0 | 工作记忆 | 当前会话消息 | 会话级 |
| L1 | 情景记忆 | 会话摘要、主题、偏好 | 中期 |
| L2 | 语义记忆 | 知识库、长期记忆 | 长期 |
| L3 | 基因记忆 | 智能体进化特征 | 永久 |

### 2.4 技能管理器 (skills-manager-lite.js)

**文件位置**: `/mnt/rsdata/mgchat/server-lite/src/skills-manager-lite.js`

**主要职责**:
- 技能模板管理
- 技能安装/卸载
- 技能匹配和注入
- 提示词防护

**技能来源**:
1. Skillhub 官方
2. OpenClaw 官方
3. Xaapi 技能导航
4. 复旦技能库

**安全特性**:
- 提示词注入检测
- 关键词过滤
- 风险等级评估

### 2.5 群组管理器 (group-manager-lite.js)

**文件位置**: `/mnt/rsdata/mgchat/server-lite/src/group-manager-lite.js`

**主要职责**:
- 群聊创建和管理
- 成员管理
- 消息历史存储
- 话题管理
- 讨论模式支持

**讨论模式**:
- `debate`: 辩论模式
- `parallel`: 并行回复
- `sequential`: 顺序回复

### 2.6 智能体状态管理器 (agent-state-manager-lite.js)

**文件位置**: `/mnt/rsdata/mgchat/server-lite/src/agent-state-manager-lite.js`

**主要职责**:
- 智能体状态跟踪
- 工作状态管理
- 性能指标统计
- 子代理管理

**状态类型**:
- `idle`: 空闲
- `working`: 工作中
- `completed`: 完成
- `error`: 错误

### 2.7 工具管理器 (tool-manager.js)

**文件位置**: `/mnt/rsdata/mgchat/server-lite/src/tool-manager.js`

**主要职责**:
- 工具注册和管理
- CLI命令执行
- 技能调用
- RAG查询

**内置工具**:
- `git-status`: Git状态检查
- `git-log`: Git日志查看
- `npm-list`: NPM包列表

### 2.8 定时任务调度器 (cron-scheduler.js)

**文件位置**: `/mnt/rsdata/mgchat/server-lite/src/cron-scheduler.js`

**主要职责**:
- 定时任务调度
- 多种调度模式支持
- 任务持久化

**调度模式**:
```javascript
// 间隔模式
{ kind: 'every', everyMs: 60000 }

// Cron表达式
{ kind: 'cron', expr: '0 9 * * *' }

// 指定时间
{ kind: 'at', at: '2026-03-12T10:00:00Z' }
```

### 2.9 智能体路由器 (agent-router.js)

**文件位置**: `/mnt/rsdata/mgchat/server-lite/src/agent-router.js`

**主要职责**:
- 群聊消息路由
- 智能体选择策略

**路由策略**:
| 策略 | 说明 |
|------|------|
| `all` | 全员回复 |
| `mention` | @提及触发 |
| `skill-match` | 技能匹配 |
| `coordinator` | 协调人模式 |
| `round-robin` | 轮询模式 |
| `parallel` | 并行模式 |

### 2.10 RAG客户端 (rag-client-lite.js)

**文件位置**: `/mnt/rsdata/mgchat/server-lite/src/rag-client-lite.js`

**主要职责**:
- 知识库查询
- 文档管理
- 服务状态检查

**查询模式**:
- `mix`: 混合模式
- `dense`: 稠密检索
- `sparse`: 稀疏检索

### 2.11 语音消息处理器 (voice-message-handler.js)

**文件位置**: `/mnt/rsdata/mgchat/server-lite/src/voice-message-handler.js`

**主要职责**:
- 语音转文字
- 音频格式转换
- 波形生成

**支持的格式**:
- 输入: OGG, MP3, WAV, WebM
- 输出: Opus/OGG

---

## 三、API接口文档

### 3.1 基础接口

#### 健康检查
```
GET /api/health
Response: { success: true, server: 'mgchat-server-lite', version: '1.0.0', status: 'healthy' }
```

#### 服务状态
```
GET /api/status
Response: { success: true, uptime: 12345, clients: {...}, groups: 5, claws: 3 }
```

### 3.2 Claw管理

#### 获取Claw列表
```
GET /api/claws
Response: { success: true, claws: [...] }
```

#### 配置Claw
```
POST /api/claws/config
Body: { id, name, type, gatewayUrl, ... }
```

#### 删除Claw
```
DELETE /api/claws/config?id={clawId}
```

### 3.3 会话管理

#### 新建会话
```
POST /api/session/new
Body: { clawId, agentId }
Response: { success: true, sessionId: 'chat-xxx' }
```

#### 删除会话
```
DELETE /api/session/{clawId}/{agentId}/{chatId}
```

#### 获取历史
```
GET /api/history?clawId={}&agentId={}&chatId={}
GET /api/history/{clawId}/{agentId}/{chatId}
```

### 3.4 消息发送

#### WebSocket消息格式
```json
{
  "type": "private_chat",
  "clawId": "openclaw-xxx",
  "agentId": "main",
  "message": "你好",
  "chatId": "default",
  "nodeId": "optional-node-id"
}
```

#### 流式响应
```json
// 开始
{"type": "stream_start", "clawId": "...", "agentId": "..."}

// 内容块
{"type": "stream_chunk", "text": "你好"}

// 结束
{"type": "stream_end", "clawId": "...", "agentId": "..."}

// 错误
{"type": "stream_error", "error": "..."}
```

### 3.5 群聊管理

#### 获取群聊列表
```
GET /api/groups
```

#### 创建群聊
```
POST /api/groups
Body: { name, members: [...], settings: {...} }
```

#### 获取/更新/删除群聊
```
GET /api/groups/{groupId}
PUT /api/groups/{groupId}
DELETE /api/groups/{groupId}
```

#### 话题管理
```
GET /api/groups/{groupId}/topics
POST /api/groups/{groupId}/topics
DELETE /api/groups/{groupId}/topics/{topicId}
```

### 3.6 技能管理

#### 获取技能列表
```
GET /api/skills
```

#### 搜索技能
```
GET /api/skillhub/search?q={query}
```

#### 安装技能
```
POST /api/skillhub/install
Body: { slug: 'skill-name' }
```

#### 技能绑定
```
GET /api/skillhub/bindings?clawId={}&agentId={}
POST /api/skillhub/bindings
Body: { clawId, agentId, skills: [...] }
```

### 3.7 记忆系统

#### 获取记忆上下文
```
GET /api/viking/context?agentId={}&clawId={}&sessionId={}&level={all|l0|l1|l2}
```

#### 获取会话列表
```
GET /api/viking/sessions?clawId={}&agentId={}
```

#### 记忆预览
```
GET /api/viking/context-preview?agentId={}&clawId={}&sessionId={}&query={}
```

### 3.8 RAG查询

#### 知识库查询
```
POST /api/rag/query
Body: { query: '...', mode: 'mix' }
```

#### 文档管理
```
GET /api/rag/documents
POST /api/rag/documents
DELETE /api/rag/documents/{docId}
```

### 3.9 工具执行

#### 执行工具
```
POST /api/tools/execute
Body: { tool_id: 'git-status', parameters: {} }
```

#### 工具列表
```
GET /api/tools
```

### 3.10 定时任务

#### 任务管理
```
GET /api/cron/list
POST /api/cron/add
POST /api/cron/remove
POST /api/cron/enable
POST /api/cron/disable
```

### 3.11 文件上传

#### 图片上传
```
POST /api/upload/image
Response: { success: true, image: { id, url, size, type } }
```

#### 视频上传
```
POST /api/upload/video
```

#### 文件上传
```
POST /api/upload/file
Header: x-filename: filename.ext
```

### 3.12 语音处理

#### 语音转录
```
POST /api/voice/transcribe
Body: audio binary data
Response: { success: true, text: '...' }
```

### 3.13 SSE事件流

#### 事件订阅
```
GET /api/events/stream
Content-Type: text/event-stream
```

#### 事件回放
```
GET /api/events/replay?lastId={}&limit={}
```

---

## 四、WebSocket协议

### 4.1 连接流程

```
1. 客户端连接 ws://host:8015
2. 发送 identify 消息
3. 收到 identified 确认
4. 开始正常消息交互
```

### 4.2 消息类型

| 类型 | 方向 | 说明 |
|------|------|------|
| `ping/pong` | 双向 | 心跳 |
| `identify` | 客户端->服务端 | 客户端标识 |
| `identified` | 服务端->客户端 | 标识确认 |
| `register_uni_ai` | 客户端->服务端 | Uni-AI注册 |
| `private_chat` | 客户端->服务端 | 私聊消息 |
| `group_message` | 双向 | 群聊消息 |
| `get_history` | 客户端->服务端 | 获取历史 |
| `get_status` | 客户端->服务端 | 获取状态 |
| `status_update` | 服务端->客户端 | 状态更新 |
| `stream_*` | 服务端->客户端 | 流式响应 |
| `rag_query` | 客户端->服务端 | RAG查询 |

---

## 五、数据存储

### 5.1 目录结构

```
/mnt/rsdata/mgchat/storage-lite/
├── mgchat-lite.db          # SQLite数据库
├── groups/                  # 群聊数据
│   └── {groupId}.json
├── private/                 # 私聊数据
│   └── {clawId}/
│       └── {agentId}/
│           └── {chatId}.json
├── skills/                  # 技能数据
│   ├── templates/          # 技能模板
│   ├── installed/          # 已安装技能
│   ├── categories.json     # 分类
│   └── bindings.json       # 绑定关系
├── images/                  # 图片文件
├── videos/                  # 视频文件
├── files/                   # 通用文件
├── voice/                   # 语音文件
└── memory/                  # 记忆数据
    ├── sessions/           # 会话记忆
    └── qmd/                # QMD索引
```

### 5.2 SQLite表结构

#### groups 表
```sql
CREATE TABLE groups (
  id TEXT PRIMARY KEY,
  name TEXT,
  members TEXT,      -- JSON
  settings TEXT,     -- JSON
  topics TEXT,       -- JSON
  created_at TEXT,
  updated_at TEXT
);
```

#### agent_states 表
```sql
CREATE TABLE agent_states (
  key TEXT PRIMARY KEY,
  state TEXT,        -- JSON
  updated_at TEXT
);
```

#### cron_jobs 表
```sql
CREATE TABLE cron_jobs (
  id TEXT PRIMARY KEY,
  name TEXT,
  schedule TEXT,     -- JSON
  payload TEXT,      -- JSON
  enabled INTEGER,
  last_run TEXT,
  next_run TEXT
);
```

#### events 表
```sql
CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT,
  agent_id TEXT,
  event TEXT,        -- JSON
  created_at TEXT
);
```

---

## 六、配置说明

### 6.1 环境变量

| 变量名 | 默认值 | 说明 |
|--------|--------|------|
| `HOST` | 0.0.0.0 | 监听地址 |
| `PORT` | 8015 | 服务端口 |
| `DATA_PATH` | /mnt/rsdata/mgchat/storage-lite | 数据目录 |
| `LOG_LEVEL` | INFO | 日志级别 |
| `OPENVIKING_API_URL` | http://localhost:9622 | OpenViking地址 |
| `OLLAMA_HOST` | http://localhost:11434 | Ollama地址 |
| `RAG_SERVICE_URL` | http://localhost:8020 | RAG服务地址 |
| `PROMPT_OPTIMIZER_URL` | http://localhost:3898 | 提示词优化服务 |
| `SKILLS_PATH` | /mnt/rsdata/mgchat/storage-lite/skills | 技能目录 |

### 6.2 Claw配置文件

**文件位置**: `/mnt/rsdata/mgchat/server-lite/src/claw-config-lite.js`

```javascript
module.exports = {
  CLAW_SERVERS: [
    {
      id: 'openclaw-xxx',
      name: 'OpenClaw实例',
      type: 'gateway',
      enabled: true,
      gatewayUrl: 'ws://127.0.0.1:18789',
      token: 'your-token',
      password: 'your-password',
      defaultAgent: 'main',
      agents: [
        { id: 'main', name: '主助手', enabled: true, icon: '🤖' }
      ]
    }
  ]
};
```

### 6.3 OpenViking配置

**文件位置**: `/mnt/rsdata/mgchat/server-lite/ov.conf`

```json
{
  "storage": {
    "vectordb": {
      "name": "context",
      "backend": "local",
      "path": "/mnt/rsdata/mgchat/storage/openviking-data"
    }
  },
  "embedding": {
    "dense": {
      "provider": "openai",
      "api_base": "http://localhost:11434/v1",
      "model": "nomic-embed-text",
      "dimension": 768
    }
  },
  "server": {
    "host": "0.0.0.0",
    "port": 9622
  }
}
```

---

## 七、启动和运维

### 7.1 启动脚本

**文件位置**: `/mnt/rsdata/mgchat/server-lite/start.sh`

```bash
# 启动全部服务
./start.sh start

# 仅启动OpenViking
./start.sh start-openviking

# 仅启动Server Lite
./start.sh start-server

# 停止服务
./start.sh stop

# 重启服务
./start.sh restart

# 查看状态
./start.sh status
```

### 7.2 服务依赖

```
启动顺序:
1. Ollama (端口 11434)
2. OpenViking (端口 9622)
3. Server Lite (端口 8015)
4. Proxy Server (端口 8016) - 可选
```

### 7.3 日志管理

日志输出到标准输出，可通过以下方式查看：
```bash
# 使用 systemd
journalctl -u mgchat-lite -f

# 使用 PM2
pm2 logs mgchat-lite

# 直接运行
node src/mgchat-server-lite.js 2>&1 | tee logs/mgchat.log
```

---

## 八、已知问题和Bug分析

### 8.1 高优先级Bug

#### Bug #1: 变量未声明就使用
**文件**: mgchat-server-lite.js:1170
**问题**: `fullMessage` 在CLI工具匹配分支中未声明
**修复建议**:
```javascript
// 在函数开头声明
let fullMessage = message;
```

#### Bug #2: fetch timeout参数无效
**文件**: mgchat-server-lite.js:2009, 2027
**问题**: Node.js原生fetch不支持timeout参数
**修复建议**:
```javascript
const controller = new AbortController();
const timeoutId = setTimeout(() => controller.abort(), 3000);
try {
  const response = await fetch(url, { signal: controller.signal });
} finally {
  clearTimeout(timeoutId);
}
```

#### Bug #3: 竞态条件
**文件**: mgchat-server-lite.js
**问题**: `pendingAiResponses` Map并发访问无同步保护
**修复建议**: 使用异步锁或队列机制

### 8.2 中优先级Bug

#### Bug #4: 内存泄漏风险
**问题**: `ironclawSessions` 和 `agentProcessingStates` 在错误路径下可能残留
**修复建议**: 添加定期清理机制

#### Bug #5: 重复方法定义
**文件**: voice-message-handler.js
**问题**: `transcribeWithWhisper` 方法定义了两次
**修复建议**: 删除重复定义，保留一个版本

#### Bug #6: setTimeout最大延迟限制
**文件**: cron-scheduler.js:71
**问题**: setTimeout最大延迟约24.8天，超过会溢出
**修复建议**: 已有处理，但可以优化为分段调度

### 8.3 低优先级Bug

#### Bug #7: 文件名编码
**文件**: group-manager-lite.js
**问题**: `encodeURIComponent` 替换 `%` 可能导致文件名不可读
**修复建议**: 使用更友好的文件名清理函数

#### Bug #8: 命令执行超时处理
**文件**: tool-manager.js
**问题**: spawn timeout后进程可能未正确清理
**修复建议**: 添加进程kill逻辑

---

## 九、性能优化建议

### 9.1 内存优化
- 定期清理LRU缓存
- 限制历史消息数量
- 使用流式处理大文件

### 9.2 连接优化
- 实现连接池管理
- 添加请求限流
- 优化心跳间隔

### 9.3 存储优化
- 定期归档旧数据
- 使用索引优化查询
- 考虑分表存储

---

## 十、安全建议

### 10.1 输入验证
- 所有用户输入进行校验
- 防止路径遍历攻击
- 限制文件上传大小

### 10.2 认证授权
- 添加API认证机制
- 实现权限控制
- 日志记录敏感操作

### 10.3 数据安全
- 敏感数据加密存储
- 定期备份
- 访问日志审计

---

## 十一、版本历史

| 版本 | 日期 | 变更说明 |
|------|------|----------|
| V13 | 2026-03-11 | 全面技术文档整理，Bug分析 |
| V12 | - | OpenViking集成优化 |
| V11 | - | 技能系统增强 |
| V10 | - | 群聊功能完善 |

---

## 十二、联系方式

- **项目路径**: /mnt/rsdata/mgchat/server-lite
- **文档维护**: MGChat Team
- **更新日期**: 2026-03-11
