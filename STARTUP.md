# 8015 服务器启动文档

## 服务架构概览

```
┌─────────────────────────────────────────────────────────────────┐
│                        8015 服务器                               │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│  ┌─────────────┐    ┌─────────────┐    ┌─────────────┐         │
│  │ Server Lite │    │ OpenViking  │    │   Proxy     │         │
│  │   :8015     │───▶│   :9622     │    │   :8016     │         │
│  │  (主服务)    │    │  (记忆系统)  │    │  (代理服务)  │         │
│  └─────────────┘    └─────────────┘    └─────────────┘         │
│         │                  │                                    │
│         ▼                  ▼                                    │
│  ┌─────────────┐    ┌─────────────┐                            │
│  │  Embedding  │    │     LLM     │                            │
│  │   :9997     │    │   :11005    │                            │
│  │ (向量服务)   │    │ (模型推理)   │                            │
│  └─────────────┘    └─────────────┘                            │
│                                                                 │
│  ┌─────────────┐    ┌─────────────┐    ┌─────────────┐         │
│  │  OpenClaw   │    │  IronClaw   │    │Apple OpenClaw│         │
│  │   :18789    │    │   :3300     │    │  :17789(远程)│         │
│  │ (智能体网关) │    │ (智能体)     │    │  (远程智能体) │         │
│  └─────────────┘    └─────────────┘    └─────────────┘         │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘
```

## 服务清单

### 核心服务（必须启动）

| 服务名 | 端口 | 说明 | 启动方式 |
|--------|------|------|----------|
| Server Lite | 8015 | 主服务，提供 Web 界面和 API | `node src/mgchat-server-lite.js` |
| OpenViking | 9622 | 记忆系统，VK 三层存储 | `python -m openviking serve --port 9622` |
| Proxy | 8016 | 代理服务，Git/System 代理 | `node src/server-proxy-lite.js` |

### 依赖服务（推荐启动）

| 服务名 | 端口 | 说明 | 启动方式 |
|--------|------|------|----------|
| Embedding | 9997 | 向量嵌入服务，用于语义搜索 | 见下方详细说明 |
| LLM | 11005 | 大模型推理服务 | vLLM / XInference |

### Claw 服务（智能体网关）

| 服务名 | 端口 | 说明 | 启动方式 |
|--------|------|------|----------|
| 9555ES OpenClaw | 18789 | 本地智能体网关 | `systemctl --user start openclaw-gateway` |
| IronClaw | 3300 | IronClaw 智能体 | `systemctl --user start ironclaw` |
| Apple OpenClaw | 17789 | 远程智能体 (10.10.1.11) | 远程服务器启动 |

### 应用台服务

| 应用名 | 端口 | 说明 | 启动方式 |
|--------|------|------|----------|
| 三省六部 | 7891 | 代码审查系统 | `python3 /home/maoenping/edict/dashboard/server.py --port 7891` |
| Code Server | 6688 | 代码编辑器 | `systemctl --user start code-server` |
| Claude Code GUI | 3031 | Claude Code 可视化界面 | `cloudcli --port 3031` |
| AIRouter | 8081 | 多端口智能路由 | `python3 /home/maoenping/AIRouter/web_dashboard_v2.py` |
| RAG-Anything | 3030 | 多模态知识库 (图像/表格/公式) | `/mnt/rsdata/mgchat/rag-anything-venv/bin/python server.py` |
| RAGFlow | 280 | RAG知识库管理 | Docker 容器 |
| XInference | 9997 | 模型推理服务 | 与 Embedding 共用端口 |

#### 应用台服务启动详情

**三省六部 (7891)**
```bash
# 启动看板服务器
cd /home/maoenping/edict
python3 dashboard/server.py --port 7891

# 启动数据刷新循环（后台）
nohup bash scripts/run_loop.sh > /tmp/edict-loop.log 2>&1 &
```

**Code Server (6688)**
```bash
# 使用 systemd 服务
systemctl --user start code-server
systemctl --user status code-server

# 或直接启动
code-server --config ~/.code-server/config.yaml
```

**Claude Code GUI (3031)**
```bash
# 使用 cloudcli 命令
cloudcli --port 3031

# 或使用完整命令名
claude-code-ui --port 3031

# 后台启动
nohup cloudcli --port 3031 > /tmp/claude-code-gui.log 2>&1 &
```

**AIRouter (8081)**
```bash
# 直接启动
cd /home/maoenping/AIRouter
python3 web_dashboard_v2.py

# 后台启动
nohup python3 /home/maoenping/AIRouter/web_dashboard_v2.py > /tmp/airouter.log 2>&1 &
```

**RAG-Anything 多模态服务 (3030)**
```bash
# 使用虚拟环境启动
cd /mnt/rsdata/mgchat/rag-anything
source /mnt/rsdata/mgchat/rag-anything-venv/bin/activate
python server.py

# 后台启动
nohup /mnt/rsdata/mgchat/rag-anything-venv/bin/python /mnt/rsdata/mgchat/rag-anything/server.py > /tmp/rag-anything.log 2>&1 &
```

**支持的文档格式**: PDF, Word, 图片, 表格, 公式等

**RAGFlow (280)**
```bash
# RAGFlow 通过 Docker 运行
cd /home/maoenping/ragflow/docker
docker-compose up -d

# 查看状态
docker ps | grep ragflow
```

---

## 快速启动

### 一键启动检查

```bash
cd /mnt/rsdata/mgchat/server-lite
chmod +x start-all.sh
./start-all.sh
```

脚本会自动：
1. 检查所有服务状态
2. 启动未运行的核心服务
3. 汇总报告服务状态
4. 显示健康检查结果

### 单独启动服务

```bash
# 启动 Server Lite
cd /mnt/rsdata/mgchat/server-lite
node src/mgchat-server-lite.js

# 或使用原有脚本
./start.sh start-server
```

---

## Embedding 服务启动方法

Embedding 服务使用 `bge-small-zh-v1.5` 模型提供向量嵌入功能。

### 方式一：使用启动脚本（推荐）

```bash
cd /mnt/rsdata/mgchat/server-lite
./start-embedding.sh start     # 启动服务
./start-embedding.sh stop      # 停止服务
./start-embedding.sh restart   # 重启服务
./start-embedding.sh status    # 查看状态
./start-embedding.sh test      # 测试嵌入 API
```

### 方式二：直接启动

```bash
cd /mnt/rsdata/mgchat/server/src
source /mnt/rsdata/mgchat/rag-anything-venv/bin/activate
export CUDA_VISIBLE_DEVICES=1
export EMBEDDING_PORT=9997
python embedding-service.py
```

### 方式三：使用 systemd 服务

```bash
# 启动服务
systemctl --user start mgchat-embedding

# 查看状态
systemctl --user status mgchat-embedding

# 开机自启
systemctl --user enable mgchat-embedding
```

### 方式四：后台启动

```bash
cd /mnt/rsdata/mgchat/server/src
source /mnt/rsdata/mgchat/rag-anything-venv/bin/activate
export CUDA_VISIBLE_DEVICES=1
export EMBEDDING_PORT=9997
nohup python embedding-service.py > /tmp/embedding.log 2>&1 &
echo $! > /tmp/embedding.pid
```

### 验证服务

```bash
# 检查端口
nc -z localhost 9997 && echo "服务运行中"

# 测试 API
curl http://localhost:9997/health
# 返回: {"status":"ok","model":"bge-small-zh-v1.5"}

# 测试嵌入
curl -X POST http://localhost:9997/v1/embeddings \
  -H "Content-Type: application/json" \
  -d '{"input": "测试文本"}'
```

---

## LLM 服务启动方法

### 方式一：vLLM

```bash
cd /mnt/rsdata/mgchat
source rag-anything-venv/bin/activate

# 启动 vLLM 服务
python -m vllm.entrypoints.openai.api_server \
    --model <模型名> \
    --port 11005 \
    --host 0.0.0.0 \
    --tensor-parallel-size 1
```

### 方式二：使用启动脚本

```bash
cd /mnt/rsdata/mgchat
./start-vllm.sh
```

---

## OpenViking 启动方法

### 方式一：使用启动脚本

```bash
cd /mnt/rsdata/mgchat/server-lite
./start.sh start-openviking
```

### 方式二：手动启动

```bash
cd /mnt/rsdata/mgchat/storage/openviking-data
python -m openviking serve --port 9622 --config /mnt/rsdata/mgchat/server-lite/ov.conf
```

### 验证服务

```bash
curl http://localhost:9622/health
# 返回: {"status":"ok"}
```

---

## systemd 服务管理

当前已配置的 systemd 用户服务：

```bash
# 查看所有服务状态
systemctl --user list-units --type=service --state=running

# OpenClaw Gateway
systemctl --user status openclaw-gateway
systemctl --user start openclaw-gateway
systemctl --user stop openclaw-gateway

# IronClaw
systemctl --user status ironclaw
systemctl --user start ironclaw
systemctl --user stop ironclaw

# ZeroClaw
systemctl --user status zeroclaw-daemon
systemctl --user start zeroclaw-daemon
```

---

## 数据库服务

服务器上运行以下数据库服务：

| 数据库 | 端口 | 状态 | 说明 |
|--------|------|------|------|
| PostgreSQL | 5432 | 运行中 | 主数据库 |
| MySQL | 3306 | 运行中 | 关系型数据库 |
| Redis | 6379 | 运行中 | 缓存服务 |
| MongoDB | 27017 | 未运行 | 文档数据库 |

### 数据库状态检查

```bash
# PostgreSQL
systemctl status postgresql
nc -z localhost 5432 && echo "PostgreSQL 运行中"

# MySQL
systemctl status mysql
nc -z localhost 3306 && echo "MySQL 运行中"

# Redis
nc -z localhost 6379 && echo "Redis 运行中"
```

---

## 常见问题

### 1. Embedding 服务启动失败

检查：
- GPU 是否可用：`nvidia-smi`
- 虚拟环境是否存在：`ls /mnt/rsdata/mgchat/rag-anything-venv`
- 模型是否存在：`ls /mnt/rsdata/mgchat/models/BAAI/bge-small-zh-v1.5`

### 2. OpenViking 连接失败

检查：
- OpenViking 服务是否运行：`curl http://localhost:9622/health`
- 配置文件是否正确：`cat /mnt/rsdata/mgchat/server-lite/ov.conf`

### 3. Claw 服务未连接

检查：
- Gateway 服务状态：`systemctl --user status openclaw-gateway`
- WebSocket 连接：`curl -i -N -H "Connection: Upgrade" -H "Upgrade: websocket" -H "Sec-WebSocket-Key: test" -H "Sec-WebSocket-Version: 13" http://localhost:18789/ws`

### 4. 应用台页面空白

检查外部应用服务是否运行：
```bash
# 检查各端口
nc -z localhost 7891 && echo "三省六部 OK" || echo "三省六部 未运行"
nc -z localhost 6688 && echo "Code Server OK" || echo "Code Server 未运行"
nc -z localhost 3031 && echo "CLI UI OK" || echo "CLI UI 未运行"
nc -z localhost 8081 && echo "AIRouter OK" || echo "AIRouter 未运行"
```

---

## 环境变量

| 变量名 | 默认值 | 说明 |
|--------|--------|------|
| PORT | 8015 | Server Lite 端口 |
| HOST | 0.0.0.0 | 监听地址 |
| OPENVIKING_API_URL | http://localhost:9622 | OpenViking API 地址 |
| OPENVIKING_PORT | 9622 | OpenViking 端口 |
| EMBEDDING_PORT | 9997 | Embedding 服务端口 |
| CUDA_VISIBLE_DEVICES | 1 | GPU 设备编号 |

---

## 日志位置

| 服务 | 日志文件 |
|------|----------|
| Server Lite | 控制台输出 |
| OpenViking | `/mnt/rsdata/mgchat/storage/openviking-data/openviking.log` |
| Proxy | `/tmp/proxy-lite.log` |
| Embedding | `/tmp/embedding.log` |
| vLLM | `/mnt/rsdata/mgchat/logs/vllm.log` |

---

## 访问地址

启动完成后可访问：

### 核心服务
- **主界面**: http://localhost:8015
- **API 文档**: http://localhost:8015/api/health
- **VK 状态**: http://localhost:8015/api/vk/status
- **OpenViking**: http://localhost:9622
- **代理服务**: http://localhost:8016
- **Embedding**: http://localhost:9997
- **LLM**: http://localhost:11005

### 应用台服务
- **三省六部**: http://localhost:7891
- **Code Server**: http://localhost:6688
- **Claude Code GUI**: http://localhost:3031
- **AIRouter**: http://localhost:8081
- **RAG-Anything**: http://localhost:3030 (多模态)
- **RAGFlow**: http://localhost:280

### Claw 服务
- **9555ES OpenClaw**: http://localhost:18789
- **IronClaw**: http://localhost:3300
- **Apple OpenClaw**: http://10.10.1.11:17789 (远程)
