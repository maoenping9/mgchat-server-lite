#!/bin/bash
# 8015服务器服务启动检查脚本
# 功能：检查所有服务状态，未启动的服务尝试启动，最后汇总报告

set -e

# 颜色定义
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
NC='\033[0m'

# 工作目录
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="/mnt/mep/mgchat"

# 结果统计
TOTAL_SERVICES=0
RUNNING_SERVICES=0
STARTED_SERVICES=0
FAILED_SERVICES=0
declare -a FAILED_LIST
declare -a WARNING_LIST

log_info() { echo -e "${GREEN}[INFO]${NC} $1"; }
log_warn() { echo -e "${YELLOW}[WARN]${NC} $1"; }
log_error() { echo -e "${RED}[ERROR]${NC} $1"; }
log_debug() { echo -e "${BLUE}[DEBUG]${NC} $1"; }
log_skip() { echo -e "${CYAN}[SKIP]${NC} $1"; }

check_port() {
    local port=$1
    nc -z localhost "$port" 2>/dev/null
    return $?
}

check_http() {
    local url=$1
    curl -s --connect-timeout 3 -o /dev/null -w "%{http_code}" "$url" 2>/dev/null
}

wait_for_port() {
    local port=$1
    local name=$2
    local max_attempts=${3:-30}
    local attempt=0
    
    while ! check_port "$port"; do
        attempt=$((attempt + 1))
        if [ $attempt -ge $max_attempts ]; then
            return 1
        fi
        sleep 1
    done
    return 0
}

record_result() {
    local name=$1
    local status=$2
    local message=$3
    
    TOTAL_SERVICES=$((TOTAL_SERVICES + 1))
    
    if [ "$status" = "running" ]; then
        RUNNING_SERVICES=$((RUNNING_SERVICES + 1))
        echo -e "  ${GREEN}✓${NC} $name: ${GREEN}运行中${NC} $message"
    elif [ "$status" = "started" ]; then
        STARTED_SERVICES=$((STARTED_SERVICES + 1))
        RUNNING_SERVICES=$((RUNNING_SERVICES + 1))
        echo -e "  ${GREEN}✓${NC} $name: ${GREEN}已启动${NC} $message"
    elif [ "$status" = "failed" ]; then
        FAILED_SERVICES=$((FAILED_SERVICES + 1))
        FAILED_LIST+=("$name: $message")
        echo -e "  ${RED}✗${NC} $name: ${RED}启动失败${NC} $message"
    elif [ "$status" = "warning" ]; then
        WARNING_LIST+=("$name: $message")
        echo -e "  ${YELLOW}!${NC} $name: ${YELLOW}警告${NC} $message"
    elif [ "$status" = "skip" ]; then
        echo -e "  ${CYAN}-${NC} $name: ${CYAN}跳过${NC} $message"
    fi
}

echo ""
echo "========================================"
echo "   8015 服务器服务启动检查"
echo "   $(date '+%Y-%m-%d %H:%M:%S')"
echo "========================================"
echo ""

# ============================================
# 第一部分：核心服务
# ============================================
echo -e "${BLUE}【核心服务】${NC}"
echo ""

# 1. OpenViking (9622)
echo "检查 OpenViking (9622)..."
if check_port 9622; then
    record_result "OpenViking" "running" "(端口 9622)"
else
    log_info "尝试启动 OpenViking..."
    cd "$PROJECT_ROOT/openviking"
    if [ -d "venv" ]; then
        source venv/bin/activate
    elif [ -d ".venv" ]; then
        source .venv/bin/activate
    fi
    
    mkdir -p "$PROJECT_ROOT/storage/openviking-data"
    cd "$PROJECT_ROOT/storage/openviking-data"
    
    nohup python -m openviking serve --port 9622 --config "$PROJECT_ROOT/server-lite/ov.conf" > openviking.log 2>&1 &
    echo $! > /tmp/openviking.pid
    
    sleep 3
    if wait_for_port 9622 "OpenViking" 10; then
        record_result "OpenViking" "started" "(端口 9622)"
    else
        record_result "OpenViking" "failed" "启动超时"
    fi
    cd "$PROJECT_ROOT"
fi

# 2. Server Lite (8015)
echo ""
echo "检查 Server Lite (8015)..."
if check_port 8015; then
    record_result "Server Lite" "running" "(端口 8015)"
else
    log_info "尝试启动 Server Lite..."
    cd "$PROJECT_ROOT/server-lite"
    export OPENVIKING_API_URL="http://localhost:9622"
    nohup node src/mgchat-server-lite.js > /tmp/server-lite.log 2>&1 &
    echo $! > /tmp/server-lite.pid
    
    sleep 3
    if wait_for_port 8015 "Server Lite" 15; then
        record_result "Server Lite" "started" "(端口 8015)"
    else
        record_result "Server Lite" "failed" "启动超时"
    fi
    cd "$PROJECT_ROOT"
fi

# 3. Proxy (8016)
echo ""
echo "检查 Proxy 服务 (8016)..."
if check_port 8016; then
    record_result "Proxy" "running" "(端口 8016)"
else
    log_info "尝试启动 Proxy..."
    cd "$PROJECT_ROOT/server-lite"
    if [ -f "src/server-proxy-lite.js" ]; then
        nohup node src/server-proxy-lite.js > /tmp/proxy-lite.log 2>&1 &
        echo $! > /tmp/proxy-lite.pid
        
        sleep 2
        if wait_for_port 8016 "Proxy" 10; then
            record_result "Proxy" "started" "(端口 8016)"
        else
            record_result "Proxy" "failed" "启动超时"
        fi
    else
        record_result "Proxy" "skip" "代理服务脚本不存在"
    fi
    cd "$PROJECT_ROOT"
fi

# ============================================
# 第二部分：依赖服务
# ============================================
echo ""
echo -e "${BLUE}【依赖服务】${NC}"
echo ""

# 4. Embedding 服务 (9997)
echo "检查 Embedding 服务 (9997)..."
if check_port 9997; then
    record_result "Embedding" "running" "(端口 9997)"
else
    log_info "尝试启动 Embedding 服务..."
    if [ -f "$SCRIPT_DIR/start-embedding.sh" ]; then
        export CUDA_VISIBLE_DEVICES=1
        export EMBEDDING_PORT=9997
        $SCRIPT_DIR/start-embedding.sh start > /dev/null 2>&1
        
        sleep 5
        if wait_for_port 9997 "Embedding" 20; then
            record_result "Embedding" "started" "(端口 9997)"
        else
            record_result "Embedding" "failed" "启动超时，检查日志: /tmp/embedding.log"
        fi
    elif [ -f "$PROJECT_ROOT/server/src/embedding-service.py" ]; then
        cd "$PROJECT_ROOT/server/src"
        if [ -d "$PROJECT_ROOT/rag-anything-venv" ]; then
            export CUDA_VISIBLE_DEVICES=1
            export EMBEDDING_PORT=9997
            nohup $PROJECT_ROOT/rag-anything-venv/bin/python embedding-service.py > /tmp/embedding.log 2>&1 &
            echo $! > /tmp/embedding.pid
            
            sleep 5
            if wait_for_port 9997 "Embedding" 20; then
                record_result "Embedding" "started" "(端口 9997)"
            else
                record_result "Embedding" "failed" "启动超时，检查GPU或模型"
            fi
        else
            record_result "Embedding" "failed" "虚拟环境不存在"
        fi
        cd "$PROJECT_ROOT"
    else
        record_result "Embedding" "skip" "embedding-service.py 不存在"
    fi
fi

# 5. LLM 服务 (11005)
echo ""
echo "检查 LLM 服务 (11005)..."
if check_port 11005; then
    record_result "LLM" "running" "(端口 11005)"
else
    record_result "LLM" "warning" "未运行 - 需要手动启动 vLLM/XInference"
fi

# ============================================
# 第三部分：Claw 服务
# ============================================
echo ""
echo -e "${BLUE}【Claw 服务】${NC}"
echo ""

# 6. 9555ES OpenClaw (18789)
echo "检查 9555ES OpenClaw (18789)..."
if check_port 18789; then
    record_result "9555ES OpenClaw" "running" "(端口 18789)"
else
    record_result "9555ES OpenClaw" "warning" "未运行 - 检查 systemd 服务"
fi

# 7. IronClaw (3300)
echo ""
echo "检查 IronClaw (3300)..."
if check_port 3300; then
    record_result "IronClaw" "running" "(端口 3300)"
else
    record_result "IronClaw" "warning" "未运行 - 检查 systemd 服务"
fi

# 8. Apple OpenClaw (远程 17789)
echo ""
echo "检查 Apple OpenClaw (远程 10.10.1.11:17789)..."
if curl -s --connect-timeout 3 http://10.10.1.11:17789 > /dev/null 2>&1; then
    record_result "Apple OpenClaw" "running" "(远程 10.10.1.11:17789)"
else
    record_result "Apple OpenClaw" "warning" "远程服务不可达"
fi

# ============================================
# 第四部分：应用台服务
# ============================================
echo ""
echo -e "${BLUE}【应用台服务】${NC}"
echo ""

# 9. 三省六部 (7891)
echo "检查 三省六部 (7891)..."
EDICT_DIR="/home/maoenping/edict"
if check_port 7891; then
    record_result "三省六部" "running" "(端口 7891)"
else
    log_info "尝试启动 三省六部..."
    if [ -f "$EDICT_DIR/dashboard/server.py" ]; then
        cd "$EDICT_DIR"
        nohup python3 "$EDICT_DIR/dashboard/server.py" --host 0.0.0.0 --port 7891 > /tmp/edict-server.log 2>&1 &
        echo $! > /tmp/edict-server.pid
        
        sleep 3
        if wait_for_port 7891 "三省六部" 15; then
            record_result "三省六部" "started" "(端口 7891)"
            
            if ! pgrep -f "run_loop.sh" > /dev/null 2>&1; then
                log_info "启动三省六部数据刷新循环..."
                nohup bash "$EDICT_DIR/scripts/run_loop.sh" > /tmp/edict-loop.log 2>&1 &
                echo -e "  ${CYAN}→${NC} 数据刷新循环已启动"
            fi
        else
            record_result "三省六部" "failed" "启动超时"
        fi
        cd "$PROJECT_ROOT"
    else
        record_result "三省六部" "skip" "服务脚本不存在: $EDICT_DIR/dashboard/server.py"
    fi
fi

# 10. Code Server (6688)
echo ""
echo "检查 Code Server (6688)..."
if check_port 6688; then
    record_result "Code Server" "running" "(端口 6688)"
else
    log_info "尝试启动 Code Server..."
    if systemctl --user is-enabled code-server.service > /dev/null 2>&1; then
        systemctl --user start code-server.service
        sleep 3
        if wait_for_port 6688 "Code Server" 15; then
            record_result "Code Server" "started" "(端口 6688)"
        else
            record_result "Code Server" "failed" "启动超时"
        fi
    else
        record_result "Code Server" "skip" "systemd 服务未配置"
    fi
fi

# 11. Claude Code GUI (3031)
echo ""
echo "检查 Claude Code GUI (3031)..."
if check_port 3031; then
    record_result "Claude Code GUI" "running" "(端口 3031)"
else
    log_info "尝试启动 Claude Code GUI..."
    CLOUDCLI_PATH=$(which cloudcli 2>/dev/null || which claude-code-ui 2>/dev/null)
    if [ -n "$CLOUDCLI_PATH" ]; then
        nohup $CLOUDCLI_PATH --port 3031 > /tmp/claude-code-gui.log 2>&1 &
        echo $! > /tmp/claude-code-gui.pid
        
        sleep 3
        if wait_for_port 3031 "Claude Code GUI" 15; then
            record_result "Claude Code GUI" "started" "(端口 3031)"
        else
            record_result "Claude Code GUI" "failed" "启动超时，检查日志: /tmp/claude-code-gui.log"
        fi
    else
        record_result "Claude Code GUI" "skip" "cloudcli 命令未找到"
    fi
fi

# 12. AIRouter (8081)
echo ""
echo "检查 AIRouter (8081)..."
AIROUTER_DIR="/home/maoenping/AIRouter"
if check_port 8081; then
    record_result "AIRouter" "running" "(端口 8081)"
else
    log_info "尝试启动 AIRouter..."
    if [ -f "$AIROUTER_DIR/web_dashboard_v2.py" ]; then
        cd "$AIROUTER_DIR"
        nohup /usr/bin/python3 "$AIROUTER_DIR/web_dashboard_v2.py" > /tmp/airouter.log 2>&1 &
        echo $! > /tmp/airouter.pid
        
        sleep 3
        if wait_for_port 8081 "AIRouter" 15; then
            record_result "AIRouter" "started" "(端口 8081)"
        else
            record_result "AIRouter" "failed" "启动超时，检查日志: /tmp/airouter.log"
        fi
        cd "$PROJECT_ROOT"
    else
        record_result "AIRouter" "skip" "服务脚本不存在: $AIROUTER_DIR/web_dashboard_v2.py"
    fi
fi

# 13. XInference/Embedding (9997) - 已在依赖服务中检查
echo ""
echo "检查 XInference (9997)..."
if check_port 9997; then
    http_code=$(check_http "http://localhost:9997/v1/models")
    if [ "$http_code" = "200" ]; then
        record_result "XInference" "running" "(端口 9997，与 Embedding 共用)"
    else
        record_result "XInference" "warning" "端口开放但 API 未就绪"
    fi
else
    record_result "XInference" "skip" "未运行"
fi

# 14. RAG-Anything 多模态服务 (3030)
echo ""
echo "检查 RAG-Anything 多模态服务 (3030)..."
if check_port 3030; then
    http_code=$(check_http "http://localhost:3030/health")
    if [ "$http_code" = "200" ]; then
        record_result "RAG-Anything" "running" "(端口 3030，多模态)"
    else
        record_result "RAG-Anything" "warning" "端口开放但服务未就绪"
    fi
else
    log_info "尝试启动 RAG-Anything 多模态服务..."
    RAG_ANYTHING_DIR="/mnt/mep/mgchat/rag-anything"
    RAG_VENV="/mnt/mep/mgchat/rag-anything-venv"
    
    if [ -f "$RAG_ANYTHING_DIR/server.py" ] && [ -d "$RAG_VENV" ]; then
        cd "$RAG_ANYTHING_DIR"
        nohup $RAG_VENV/bin/python server.py > /tmp/rag-anything.log 2>&1 &
        echo $! > /tmp/rag-anything.pid
        
        sleep 5
        if wait_for_port 3030 "RAG-Anything" 20; then
            record_result "RAG-Anything" "started" "(端口 3030，多模态)"
        else
            record_result "RAG-Anything" "failed" "启动超时，检查日志: /tmp/rag-anything.log"
        fi
        cd "$PROJECT_ROOT"
    else
        record_result "RAG-Anything" "skip" "服务未配置"
    fi
fi

# ============================================
# 汇总报告
# ============================================
echo ""
echo "========================================"
echo "   服务状态汇总"
echo "========================================"
echo ""
echo -e "总服务数: ${TOTAL_SERVICES}"
echo -e "已运行:   ${GREEN}${RUNNING_SERVICES}${NC}"
echo -e "本次启动: ${CYAN}${STARTED_SERVICES}${NC}"
echo -e "启动失败: ${RED}${FAILED_SERVICES}${NC}"
echo -e "警告数:   ${YELLOW}${#WARNING_LIST[@]}${NC}"
echo ""

if [ ${#FAILED_LIST[@]} -gt 0 ]; then
    echo -e "${RED}失败的服务:${NC}"
    for item in "${FAILED_LIST[@]}"; do
        echo -e "  ${RED}✗${NC} $item"
    done
    echo ""
fi

if [ ${#WARNING_LIST[@]} -gt 0 ]; then
    echo -e "${YELLOW}警告的服务:${NC}"
    for item in "${WARNING_LIST[@]}"; do
        echo -e "  ${YELLOW}!${NC} $item"
    done
    echo ""
fi

# 健康检查
echo "========================================"
echo "   健康检查"
echo "========================================"
echo ""

if check_port 8015; then
    echo -n "Server Lite API: "
    curl -s http://localhost:8015/api/health 2>/dev/null || echo -e "${RED}无响应${NC}"
    echo ""
fi

if check_port 9622; then
    echo -n "OpenViking: "
    curl -s http://localhost:9622/health 2>/dev/null || echo -e "${RED}无响应${NC}"
    echo ""
fi

if check_port 8015; then
    echo -n "VK 状态: "
    curl -s http://localhost:8015/api/vk/status 2>/dev/null | python3 -c "import sys,json; d=json.load(sys.stdin); print(f\"状态: {d.get('status','unknown')}, VK: {d.get('results',{}).get('vk',False)}, Embedding: {d.get('results',{}).get('embedding',False)}, LLM: {d.get('results',{}).get('llm',False)}\")" 2>/dev/null || echo -e "${RED}无响应${NC}"
    echo ""
fi

echo ""
echo "========================================"
echo "   访问地址"
echo "========================================"
echo ""
echo -e "${GREEN}核心服务:${NC}"
echo "  主服务:      http://localhost:8015"
echo "  OpenViking:  http://localhost:9622"
echo "  代理服务:    http://localhost:8016"
echo "  Embedding:   http://localhost:9997"
echo "  LLM:         http://localhost:11005"
echo ""
echo -e "${GREEN}应用台服务:${NC}"
echo "  三省六部:    http://localhost:7891"
echo "  Code Server: http://localhost:6688"
echo "  Claude Code: http://localhost:3031"
echo "  AIRouter:    http://localhost:8081"
echo "  RAG-Anything:http://localhost:3030 (多模态)"
echo "  RAGFlow:     http://localhost:280"
echo ""

# 返回码
if [ $FAILED_SERVICES -gt 0 ]; then
    exit 1
fi
exit 0
