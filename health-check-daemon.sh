#!/bin/bash
# MGChat 服务健康检查守护脚本
# 功能：定期检查服务状态，自动重启未运行的服务
# 用法：
#   ./health-check-daemon.sh          # 执行一次检查
#   ./health-check-daemon.sh --daemon # 后台守护模式
#   ./health-check-daemon.sh --status # 查看服务状态

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="/mnt/mep/mgchat"
LOG_FILE="/var/tmp/mgchat-health-check.log"
PID_FILE="/var/tmp/mgchat-health-check.pid"
STATUS_FILE="/var/tmp/mgchat-service-status.json"
CHECK_INTERVAL=60

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

log() {
    local timestamp=$(date '+%Y-%m-%d %H:%M:%S')
    echo -e "[$timestamp] $1" | tee -a "$LOG_FILE"
}

log_info() { log "${GREEN}[INFO]${NC} $1"; }
log_warn() { log "${YELLOW}[WARN]${NC} $1"; }
log_error() { log "${RED}[ERROR]${NC} $1"; }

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
    local max_attempts=${2:-30}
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

declare -A SERVICES
SERVICES=(
    ["openviking"]="9622:OpenViking:python -m openviking serve --port 9622 --config $PROJECT_ROOT/server-lite/ov.conf"
    ["server_lite"]="8015:Server Lite:node $PROJECT_ROOT/server-lite/src/mgchat-server-lite.js"
    ["embedding"]="9997:Embedding:$SCRIPT_DIR/start-embedding.sh start"
    ["cli_ui"]="3031:CLI UI:cloudcli --port 3031"
    ["airouter"]="8081:AIRouter:python3 /home/maoenping/AIRouter/web_dashboard_v2.py"
    ["rag_anything"]="3030:RAG-Anything:$PROJECT_ROOT/rag-anything-venv/bin/python $PROJECT_ROOT/rag-anything/server.py"
    ["edict"]="7891:三省六部:python3 /home/maoenping/edict/dashboard/server.py --port 7891"
)

declare -A SERVICE_STATUS
declare -A SERVICE_PID

start_service() {
    local name=$1
    local port=$2
    local display_name=$3
    local start_cmd=$4
    
    log_info "启动 $display_name ($name)..."
    
    case $name in
        "openviking")
            mkdir -p "$PROJECT_ROOT/storage/openviking-data"
            cd "$PROJECT_ROOT/storage/openviking-data"
            nohup python -m openviking serve --port 9622 --config "$PROJECT_ROOT/server-lite/ov.conf" > openviking.log 2>&1 &
            echo $! > /tmp/openviking.pid
            ;;
        "server_lite")
            cd "$PROJECT_ROOT/server-lite"
            export OPENVIKING_API_URL="http://localhost:9622"
            nohup node src/mgchat-server-lite.js > /tmp/server-lite.log 2>&1 &
            echo $! > /tmp/server-lite.pid
            ;;
        "embedding")
            cd "$SCRIPT_DIR"
            export CUDA_VISIBLE_DEVICES=1
            export EMBEDDING_PORT=9997
            $SCRIPT_DIR/start-embedding.sh start > /dev/null 2>&1
            ;;
        "cli_ui")
            nohup /mnt/mep/mgchat/server-lite/start-cli-ui.sh > /tmp/claude-code-gui.log 2>&1 &
            echo $! > /tmp/claude-code-gui.pid
            ;;
        "airouter")
            nohup /usr/bin/python3 /home/maoenping/AIRouter/web_dashboard_v2.py > /tmp/airouter.log 2>&1 &
            echo $! > /tmp/airouter.pid
            ;;
        "rag_anything")
            cd "$PROJECT_ROOT/rag-anything"
            nohup $PROJECT_ROOT/rag-anything-venv/bin/python server.py > /tmp/rag-anything.log 2>&1 &
            echo $! > /tmp/rag-anything.pid
            ;;
        "edict")
            cd /home/maoenping/edict
            nohup python3 /home/maoenping/edict/dashboard/server.py --host 0.0.0.0 --port 7891 > /tmp/edict-server.log 2>&1 &
            echo $! > /tmp/edict-server.pid
            ;;
    esac
    
    cd "$PROJECT_ROOT"
}

check_and_restart_services() {
    local restarted=0
    local status_json="{"
    local first=true
    
    for service_name in "${!SERVICES[@]}"; do
        local info="${SERVICES[$service_name]}"
        IFS=':' read -r port display_name start_cmd <<< "$info"
        
        local is_running=false
        local pid=""
        
        if check_port "$port"; then
            is_running=true
            pid=$(lsof -ti:$port 2>/dev/null | head -1)
            SERVICE_STATUS[$service_name]="running"
            SERVICE_PID[$service_name]="$pid"
        else
            SERVICE_STATUS[$service_name]="stopped"
            SERVICE_PID[$service_name]=""
            
            log_warn "$display_name 未运行，尝试启动..."
            start_service "$service_name" "$port" "$display_name" "$start_cmd"
            
            sleep 3
            if wait_for_port "$port" 15; then
                SERVICE_STATUS[$service_name]="restarted"
                pid=$(lsof -ti:$port 2>/dev/null | head -1)
                SERVICE_PID[$service_name]="$pid"
                log_info "$display_name 已成功启动 (PID: $pid)"
                restarted=$((restarted + 1))
            else
                SERVICE_STATUS[$service_name]="failed"
                log_error "$display_name 启动失败"
            fi
        fi
        
        if [ "$first" = true ]; then
            first=false
        else
            status_json+=","
        fi
        status_json+="\"$service_name\":{\"port\":$port,\"name\":\"$display_name\",\"status\":\"${SERVICE_STATUS[$service_name]}\",\"pid\":\"${SERVICE_PID[$service_name]}\"}"
    done
    
    status_json+="}"
    echo "$status_json" > "$STATUS_FILE"
    
    return $restarted
}

show_status() {
    echo ""
    echo "========================================"
    echo "   MGChat 服务状态"
    echo "   $(date '+%Y-%m-%d %H:%M:%S')"
    echo "========================================"
    echo ""
    
    for service_name in "${!SERVICES[@]}"; do
        local info="${SERVICES[$service_name]}"
        IFS=':' read -r port display_name start_cmd <<< "$info"
        
        if check_port "$port"; then
            local pid=$(lsof -ti:$port 2>/dev/null | head -1)
            echo -e "  ${GREEN}✓${NC} $display_name (端口 $port) - 运行中 [PID: $pid]"
        else
            echo -e "  ${RED}✗${NC} $display_name (端口 $port) - 未运行"
        fi
    done
    
    echo ""
}

daemon_mode() {
    log_info "健康检查守护进程启动 (PID: $$)"
    echo $$ > "$PID_FILE"
    
    trap 'log_info "收到退出信号"; rm -f "$PID_FILE"; exit 0' SIGINT SIGTERM
    
    while true; do
        log_info "执行健康检查..."
        check_and_restart_services
        sleep "$CHECK_INTERVAL"
    done
}

stop_daemon() {
    if [ -f "$PID_FILE" ]; then
        local pid=$(cat "$PID_FILE")
        if kill -0 "$pid" 2>/dev/null; then
            kill "$pid"
            log_info "守护进程已停止 (PID: $pid)"
        fi
        rm -f "$PID_FILE"
    else
        echo "守护进程未运行"
    fi
}

case "${1:-}" in
    --daemon)
        daemon_mode
        ;;
    --stop)
        stop_daemon
        ;;
    --status)
        show_status
        ;;
    --check)
        check_and_restart_services
        log_info "健康检查完成"
        ;;
    *)
        check_and_restart_services
        ;;
esac
