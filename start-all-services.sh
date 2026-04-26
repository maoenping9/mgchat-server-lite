#!/bin/bash
# ============================================
# 服务器一键启动脚本
# 启动所有服务并检查状态
# ============================================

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

# 日志目录
LOG_DIR="$PROJECT_ROOT/logs"
mkdir -p "$LOG_DIR"

# PID 目录
PID_DIR="/tmp/mgchat-pids"
mkdir -p "$PID_DIR"

log_info() { echo -e "${GREEN}[INFO]${NC} $1"; }
log_warn() { echo -e "${YELLOW}[WARN]${NC} $1"; }
log_error() { echo -e "${RED}[ERROR]${NC} $1"; }

check_port() {
    local port=$1
    nc -z localhost "$port" 2>/dev/null
    return $?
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

save_pid() {
    echo $1 > "$PID_DIR/$2.pid"
}

# ============================================
# 服务定义
# ============================================

declare -A SERVICES
SERVICES=(
    ["OpenViking"]="9622"
    ["Server Lite"]="8015"
    ["Embedding"]="9997"
    ["AIRouter"]="8081"
    ["RAG-Anything"]="3030"
    ["三省六部"]="7891"
    ["CLI UI"]="3031"
    ["Qwen API"]="12005"
    ["Claw Gateway"]="18789"
)

# ============================================
# 各服务启动函数
# ============================================

start_openviking() {
    log_info "启动 OpenViking (9622)..."
    if check_port 9622; then
        log_info "OpenViking 已运行"
        return 0
    fi

    local OV_DATA="$PROJECT_ROOT/storage/openviking-data"
    mkdir -p "$OV_DATA"

    cd "$OV_DATA"
    nohup python -m openviking serve --port 9622 --config "$PROJECT_ROOT/server-lite/ov.conf" > "$LOG_DIR/openviking.log" 2>&1 &
    save_pid $! openviking

    if wait_for_port 9622 "OpenViking" 15; then
        log_info "OpenViking 启动成功"
    else
        log_error "OpenViking 启动失败"
    fi
    cd "$PROJECT_ROOT"
}

start_server_lite() {
    log_info "启动 Server Lite (8015)..."
    if check_port 8015; then
        log_info "Server Lite 已运行"
        return 0
    fi

    cd "$PROJECT_ROOT/server-lite"
    export OPENVIKING_API_URL="http://localhost:9622"
    nohup node src/mgchat-server-lite.js > "$LOG_DIR/server-lite.log" 2>&1 &
    save_pid $! server-lite

    if wait_for_port 8015 "Server Lite" 15; then
        log_info "Server Lite 启动成功"
    else
        log_error "Server Lite 启动失败"
    fi
    cd "$PROJECT_ROOT"
}

start_embedding() {
    log_info "启动 Embedding 服务 (9997)..."
    if check_port 9997; then
        log_info "Embedding 服务已运行"
        return 0
    fi

    local VENV="$PROJECT_ROOT/rag-anything-venv"
    local SCRIPT="$PROJECT_ROOT/server/src/embedding-service.py"

    if [ ! -f "$SCRIPT" ] || [ ! -d "$VENV" ]; then
        log_warn "Embedding 服务未配置"
        return 1
    fi

    cd "$PROJECT_ROOT/server/src"
    export CUDA_VISIBLE_DEVICES=1
    export EMBEDDING_PORT=9997
    nohup "$VENV/bin/python" embedding-service.py > "$LOG_DIR/embedding.log" 2>&1 &
    save_pid $! embedding

    if wait_for_port 9997 "Embedding" 30; then
        log_info "Embedding 服务启动成功"
    else
        log_error "Embedding 服务启动失败"
    fi
    cd "$PROJECT_ROOT"
}

start_airouter() {
    log_info "启动 AIRouter (8081)..."
    if check_port 8081; then
        log_info "AIRouter 已运行"
        return 0
    fi

    local AIROUTER_DIR="/home/maoenping/AIRouter"
    if [ ! -f "$AIROUTER_DIR/web_dashboard_v2.py" ]; then
        log_warn "AIRouter 未配置"
        return 1
    fi

    cd "$AIROUTER_DIR"
    nohup /usr/bin/python3 "$AIROUTER_DIR/web_dashboard_v2.py" > "$LOG_DIR/airouter.log" 2>&1 &
    save_pid $! airouter

    if wait_for_port 8081 "AIRouter" 15; then
        log_info "AIRouter 启动成功"
    else
        log_error "AIRouter 启动失败"
    fi
    cd "$PROJECT_ROOT"
}

start_rag_anything() {
    log_info "启动 RAG-Anything (3030)..."
    if check_port 3030; then
        log_info "RAG-Anything 已运行"
        return 0
    fi

    local RAG_DIR="$PROJECT_ROOT/rag-anything"
    if [ ! -f "$RAG_DIR/server.py" ]; then
        log_warn "RAG-Anything 未配置"
        return 1
    fi

    cd "$RAG_DIR"
    nohup python3 server.py > "$LOG_DIR/rag-anything.log" 2>&1 &
    save_pid $! rag-anything

    if wait_for_port 3030 "RAG-Anything" 20; then
        log_info "RAG-Anything 启动成功"
    else
        log_error "RAG-Anything 启动失败"
    fi
    cd "$PROJECT_ROOT"
}

start_edict() {
    log_info "启动 三省六部 (7891)..."
    if check_port 7891; then
        log_info "三省六部 已运行"
        return 0
    fi

    local EDICT_DIR="/home/maoenping/edict"
    if [ ! -f "$EDICT_DIR/dashboard/server.py" ]; then
        log_warn "三省六部 未配置"
        return 1
    fi

    cd "$EDICT_DIR"
    nohup python3 "$EDICT_DIR/dashboard/server.py" --host 0.0.0.0 --port 7891 > "$LOG_DIR/edict-server.log" 2>&1 &
    save_pid $! edict

    if wait_for_port 7891 "三省六部" 15; then
        log_info "三省六部 启动成功"

        # 启动数据刷新循环
        if ! pgrep -f "run_loop.sh" > /dev/null 2>&1; then
            nohup bash "$EDICT_DIR/scripts/run_loop.sh" > "$LOG_DIR/edict-loop.log" 2>&1 &
            log_info "数据刷新循环已启动"
        fi
    else
        log_error "三省六部 启动失败"
    fi
    cd "$PROJECT_ROOT"
}

start_cli_ui() {
    log_info "启动 CLI UI (3031)..."
    if check_port 3031; then
        log_info "CLI UI 已运行"
        return 0
    fi

    local CLI_DIR="/home/maoenping/.npm-global/lib/node_modules/@siteboon/claude-code-ui"
    if [ ! -d "$CLI_DIR" ]; then
        log_warn "CLI UI 未安装"
        return 1
    fi

    cd "$CLI_DIR"
    export SERVER_PORT=3031
    export HOST=0.0.0.0
    nohup node server/index.js > "$LOG_DIR/cli-ui.log" 2>&1 &
    save_pid $! cli-ui

    if wait_for_port 3031 "CLI UI" 15; then
        log_info "CLI UI 启动成功"
    else
        log_error "CLI UI 启动失败"
    fi
    cd "$PROJECT_ROOT"
}

start_qwen_api() {
    log_info "检查 Qwen API (12005)..."
    if check_port 12005; then
        log_info "Qwen API 已运行"
        return 0
    fi

    log_warn "Qwen API 需要手动启动 (端口 12005)"
}

start_claw_gateway() {
    log_info "检查 Claw Gateway (18789)..."
    if check_port 18789; then
        log_info "Claw Gateway 已运行"
        return 0
    fi

    log_warn "Claw Gateway 需要通过 systemd 服务启动 (端口 18789)"
}

# ============================================
# 主函数
# ============================================

start_all() {
    echo ""
    echo "========================================"
    echo "   服务器一键启动"
    echo "   $(date '+%Y-%m-%d %H:%M:%S')"
    echo "========================================"
    echo ""

    start_openviking
    start_server_lite
    start_embedding
    start_airouter
    start_rag_anything
    start_edict
    start_cli_ui
    start_qwen_api
    start_claw_gateway

    echo ""
    echo "========================================"
    echo "   服务状态"
    echo "========================================"
    echo ""

    for name in "${!SERVICES[@]}"; do
        port=${SERVICES[$name]}
        if check_port "$port"; then
            echo -e "  ${GREEN}✓${NC} $name (端口 $port): 运行中"
        else
            echo -e "  ${RED}✗${NC} $name (端口 $port): 未运行"
        fi
    done

    echo ""
    echo "========================================"
    echo "   访问地址"
    echo "========================================"
    echo ""
    echo -e "${GREEN}核心服务:${NC}"
    echo "  Server Lite:   http://localhost:8015"
    echo "  OpenViking:    http://localhost:9622"
    echo "  Embedding:     http://localhost:9997"
    echo ""
    echo -e "${GREEN}应用台服务:${NC}"
    echo "  AIRouter:      http://localhost:8081"
    echo "  RAG-Anything:  http://localhost:3030"
    echo "  三省六部:      http://localhost:7891"
    echo "  CLI UI:        http://localhost:3031"
    echo ""
}

stop_all() {
    echo ""
    echo "========================================"
    echo "   停止所有服务"
    echo "========================================"
    echo ""

    for pidfile in "$PID_DIR"/*.pid; do
        if [ -f "$pidfile" ]; then
            name=$(basename "$pidfile" .pid)
            pid=$(cat "$pidfile")
            if kill -0 "$pid" 2>/dev/null; then
                kill "$pid" 2>/dev/null
                log_info "已停止 $name (PID: $pid)"
            fi
            rm -f "$pidfile"
        fi
    done

    # 额外清理
    pkill -f "openviking" 2>/dev/null || true
    pkill -f "mgchat-server-lite" 2>/dev/null || true
    pkill -f "embedding-service" 2>/dev/null || true
    pkill -f "rag-anything" 2>/dev/null || true
    pkill -f "AIRouter" 2>/dev/null || true
    pkill -f "edict" 2>/dev/null || true
    pkill -f "claude-code-ui" 2>/dev/null || true

    log_info "所有服务已停止"
}

status_all() {
    echo ""
    echo "========================================"
    echo "   服务状态检查"
    echo "========================================"
    echo ""

    for name in "${!SERVICES[@]}"; do
        port=${SERVICES[$name]}
        if check_port "$port"; then
            echo -e "  ${GREEN}✓${NC} $name (端口 $port): 运行中"
        else
            echo -e "  ${RED}✗${NC} $name (端口 $port): 未运行"
        fi
    done
}

usage() {
    echo ""
    echo "用法: $0 {start|stop|restart|status}"
    echo ""
    echo "命令:"
    echo "  start   - 启动所有服务"
    echo "  stop    - 停止所有服务"
    echo "  restart - 重启所有服务"
    echo "  status  - 查看服务状态"
    echo ""
    echo "服务列表:"
    for name in "${!SERVICES[@]}"; do
        echo "  $name (端口 ${SERVICES[$name]})"
    done
    echo ""
}

case "${1:-}" in
    start)
        start_all
        ;;
    stop)
        stop_all
        ;;
    restart)
        stop_all
        sleep 2
        start_all
        ;;
    status)
        status_all
        ;;
    *)
        usage
        exit 1
        ;;
esac
