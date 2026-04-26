#!/bin/bash
# MGChat Server Lite + OpenViking 统一启动脚本

set -e

# 颜色定义
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

# 工作目录
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"
OPENVIKING_DIR="$PROJECT_ROOT/openviking"

# OpenViking 配置
OPENVIKING_PORT=${OPENVIKING_PORT:-9622}
OPENVIKING_DATA_PATH=${OPENVIKING_DATA_PATH:-"$PROJECT_ROOT/storage/openviking-data"}
OPENVIKING_CONFIG=${OPENVIKING_CONFIG:-"$SCRIPT_DIR/ov.conf"}

# MiroThinker API 配置
MIROTHINKER_PORT=${MIROTHINKER_PORT:-8081}
MIROTHINKER_API_DIR="$PROJECT_ROOT/MiroThinker/apps/api-server"

# Ollama 配置
OLLAMA_HOST=${OLLAMA_HOST:-"http://localhost:11434"}
OLLAMA_EMBED_MODEL=${OLLAMA_EMBED_MODEL:-"nomic-embed-text"}
OLLAMA_VLM_MODEL=${OLLAMA_VLM_MODEL:-"llava:7b"}

# Server Lite 配置
SERVER_PORT=${SERVER_PORT:-8015}
PROXY_PORT=${PROXY_PORT:-8016}

# 日志函数
log_info() { echo -e "${GREEN}[INFO]${NC} $1"; }
log_warn() { echo -e "${YELLOW}[WARN]${NC} $1"; }
log_error() { echo -e "${RED}[ERROR]${NC} $1"; }
log_debug() { echo -e "${BLUE}[DEBUG]${NC} $1"; }

# 检查端口是否被占用
check_port() {
    local port=$1
    if nc -z localhost "$port" 2>/dev/null; then
        return 0  # 端口被占用
    fi
    return 1  # 端口空闲
}

# 等待端口可用
wait_for_port() {
    local port=$1
    local name=$2
    local max_attempts=30
    local attempt=0

    log_debug "等待 $name 服务启动 (端口 $port)..."
    while ! check_port "$port"; do
        attempt=$((attempt + 1))
        if [ $attempt -ge $max_attempts ]; then
            log_error "$name 服务启动超时"
            return 1
        fi
        sleep 1
    done
    log_info "$name 服务已启动 (端口 $port)"
    return 0
}

# 检查 Ollama 服务
check_ollama() {
    log_info "检查 Ollama 服务..."
    
    if curl -s "$OLLAMA_HOST/api/tags" > /dev/null 2>&1; then
        log_info "Ollama 服务已运行 ($OLLAMA_HOST)"
        
        # 检查 embedding 模型
        local models=$(curl -s "$OLLAMA_HOST/api/tags" | grep -o '"name":"[^"]*"' | grep -i embed || true)
        if [ -n "$models" ]; then
            log_info "Embedding 模型已安装: $OLLAMA_EMBED_MODEL"
        else
            log_warn "未找到 embedding 模型，请运行: ollama pull $OLLAMA_EMBED_MODEL"
        fi
        return 0
    else
        log_warn "Ollama 服务未运行"
        log_info "请启动 Ollama: ollama serve"
        log_info "并安装模型: ollama pull $OLLAMA_EMBED_MODEL"
        return 1
    fi
}

# 检查 OpenViking 配置文件
check_openviking_config() {
    if [ ! -f "$OPENVIKING_CONFIG" ]; then
        log_warn "OpenViking 配置文件不存在: $OPENVIKING_CONFIG"
        log_info "使用默认 Ollama 配置..."
        
        cat > "$OPENVIKING_CONFIG" << EOF
{
  "storage": {
    "vectordb": {
      "name": "context",
      "backend": "local",
      "path": "$PROJECT_ROOT/storage/openviking-data"
    },
    "agfs": {
      "port": 1833,
      "log_level": "warn",
      "path": "$PROJECT_ROOT/storage/openviking-data",
      "backend": "local"
    }
  },
  "embedding": {
    "dense": {
      "provider": "openai",
      "api_base": "$OLLAMA_HOST/v1",
      "api_key": "ollama",
      "model": "$OLLAMA_EMBED_MODEL",
      "dimension": 768
    }
  },
  "vlm": {
    "provider": "openai",
    "api_base": "$OLLAMA_HOST/v1",
    "api_key": "ollama",
    "model": "$OLLAMA_VLM_MODEL"
  },
  "server": {
    "host": "0.0.0.0",
    "port": $OPENVIKING_PORT,
    "cors_origins": ["*"]
  }
}
EOF
        log_info "配置文件已创建: $OPENVIKING_CONFIG"
    fi
}

# 启动 OpenViking 服务
start_openviking() {
    log_info "检查 OpenViking 服务..."
    
    if check_port "$OPENVIKING_PORT"; then
        log_warn "OpenViking 服务已在运行 (端口 $OPENVIKING_PORT)"
        return 0
    fi
    
    # 检查 Ollama
    check_ollama || log_warn "Ollama 不可用，OpenViking 可能无法正常工作"
    
    check_openviking_config
    
    log_info "启动 OpenViking Python 服务..."
    
    # 检查 openviking 是否安装
    if ! command -v openviking-server &> /dev/null && ! python -m openviking --help &> /dev/null 2>&1; then
        log_warn "OpenViking 未安装，尝试使用本地源码..."
        
        if [ -d "$OPENVIKING_DIR" ]; then
            cd "$OPENVIKING_DIR"
            
            # 检查虚拟环境
            if [ -d "venv" ]; then
                source venv/bin/activate
            elif [ -d ".venv" ]; then
                source .venv/bin/activate
            fi
            
            # 后台启动服务
            mkdir -p "$OPENVIKING_DATA_PATH"
            cd "$OPENVIKING_DATA_PATH"
            
            nohup python -m openviking serve --port "$OPENVIKING_PORT" --config "$OPENVIKING_CONFIG" > openviking.log 2>&1 &
            echo $! > /tmp/openviking.pid
        else
            log_error "OpenViking 未安装且本地源码不存在"
            log_error "请运行: pip install openviking 或检查 $OPENVIKING_DIR"
            return 1
        fi
    else
        # 使用已安装的 openviking
        mkdir -p "$OPENVIKING_DATA_PATH"
        cd "$OPENVIKING_DATA_PATH"
        
        nohup openviking-server --port "$OPENVIKING_PORT" --config "$OPENVIKING_CONFIG" > openviking.log 2>&1 &
        echo $! > /tmp/openviking.pid
    fi
    
    # 等待服务启动
    sleep 3
    if wait_for_port "$OPENVIKING_PORT" "OpenViking"; then
        log_info "OpenViking 服务启动成功"
        export OPENVIKING_API_URL="http://localhost:$OPENVIKING_PORT"
        return 0
    else
        log_error "OpenViking 服务启动失败"
        return 1
    fi
}

# 启动 Server Lite
start_server_lite() {
    log_info "启动 Server Lite..."
    
    cd "$SCRIPT_DIR"
    
    # 设置环境变量
    export OPENVIKING_API_URL="http://localhost:$OPENVIKING_PORT"
    export HOST="${HOST:-0.0.0.0}"
    export PORT="$SERVER_PORT"
    
    # 启动服务
    node src/mgchat-server-lite.js
}

# 启动 MiroThinker API 服务
start_mirothinker() {
    log_info "检查 MiroThinker API 服务..."
    
    if check_port "$MIROTHINKER_PORT"; then
        log_warn "MiroThinker API 服务已在运行 (端口 $MIROTHINKER_PORT)"
        export MIROTHINKER_URL="http://localhost:$MIROTHINKER_PORT"
        return 0
    fi
    
    if [ -d "$MIROTHINKER_API_DIR" ]; then
        log_info "启动 MiroThinker API 服务..."
        
        # 设置环境变量
        export MIROTHINKER_PORT
        export MIROTHINKER_HOST="0.0.0.0"
        export DEFAULT_LLM_PROVIDER=${DEFAULT_LLM_PROVIDER:-"qwen"}
        export BASE_URL=${BASE_URL:-"$OLLAMA_HOST"}
        
        cd "$MIROTHINKER_API_DIR"
        
        # 后台启动服务
        mkdir -p "$PROJECT_ROOT/logs/mirothinker-api"
        nohup bash start.sh start > "$PROJECT_ROOT/logs/mirothinker-api/start.log" 2>&1 &
        echo $! > /tmp/mirothinker-api.pid
        
        # 等待服务启动
        sleep 3
        if wait_for_port "$MIROTHINKER_PORT" "MiroThinker API"; then
            log_info "MiroThinker API 服务启动成功"
            export MIROTHINKER_URL="http://localhost:$MIROTHINKER_PORT"
            return 0
        else
            log_warn "MiroThinker API 服务启动失败，深度研究功能可能不可用"
            return 1
        fi
    else
        log_warn "MiroThinker API 目录不存在: $MIROTHINKER_API_DIR"
        log_warn "深度研究功能将不可用"
        return 1
    fi
}

# 启动代理服务
start_proxy() {
    log_info "启动代理服务..."
    
    cd "$SCRIPT_DIR"
    
    # 后台启动代理服务
    nohup node src/server-proxy-lite.js > /tmp/proxy-lite.log 2>&1 &
    echo $! > /tmp/proxy-lite.pid
    
    sleep 1
    if check_port "$PROXY_PORT"; then
        log_info "代理服务已启动 (端口 $PROXY_PORT)"
        return 0
    else
        log_warn "代理服务启动失败"
        return 1
    fi
}

# 停止所有服务
stop_services() {
    log_info "停止所有服务..."
    
    # 停止代理服务
    if [ -f /tmp/proxy-lite.pid ]; then
        local pid=$(cat /tmp/proxy-lite.pid)
        if kill -0 "$pid" 2>/dev/null; then
            kill "$pid"
            log_info "代理服务已停止"
        fi
        rm -f /tmp/proxy-lite.pid
    fi
    
    # 停止 MiroThinker API
    if [ -f /tmp/mirothinker-api.pid ]; then
        local pid=$(cat /tmp/mirothinker-api.pid)
        if kill -0 "$pid" 2>/dev/null; then
            kill "$pid"
            log_info "MiroThinker API 服务已停止"
        fi
        rm -f /tmp/mirothinker-api.pid
    fi
    
    # 停止 OpenViking
    if [ -f /tmp/openviking.pid ]; then
        local pid=$(cat /tmp/openviking.pid)
        if kill -0 "$pid" 2>/dev/null; then
            kill "$pid"
            log_info "OpenViking 服务已停止"
        fi
        rm -f /tmp/openviking.pid
    fi
    
    # 停止 AGFS (OpenViking 依赖)
    pkill -f "agfs" 2>/dev/null || true
    
    log_info "所有服务已停止"
}

# 显示状态
show_status() {
    echo ""
    echo "服务状态:"
    echo "---------"
    
    if curl -s "$OLLAMA_HOST/api/tags" > /dev/null 2>&1; then
        echo -e "Ollama:         ${GREEN}运行中${NC} ($OLLAMA_HOST)"
    else
        echo -e "Ollama:         ${RED}未运行${NC}"
    fi
    
    if check_port "$OPENVIKING_PORT"; then
        echo -e "OpenViking:     ${GREEN}运行中${NC} (端口 $OPENVIKING_PORT)"
    else
        echo -e "OpenViking:     ${RED}未运行${NC}"
    fi
    
    if check_port "$MIROTHINKER_PORT"; then
        echo -e "MiroThinker API:${GREEN}运行中${NC} (端口 $MIROTHINKER_PORT)"
    else
        echo -e "MiroThinker API:${RED}未运行${NC}"
    fi
    
    if check_port "$SERVER_PORT"; then
        echo -e "Server Lite:    ${GREEN}运行中${NC} (端口 $SERVER_PORT)"
    else
        echo -e "Server Lite:    ${RED}未运行${NC}"
    fi
    
    if check_port "$PROXY_PORT"; then
        echo -e "Proxy:          ${GREEN}运行中${NC} (端口 $PROXY_PORT)"
    else
        echo -e "Proxy:          ${RED}未运行${NC}"
    fi
    
    echo ""
}

# 主函数
main() {
    case "${1:-start}" in
        start)
            start_openviking
            start_mirothinker
            start_proxy
            start_server_lite
            ;;
        start-openviking)
            start_openviking
            ;;
        start-mirothinker)
            start_mirothinker
            ;;
        start-proxy)
            start_proxy
            ;;
        start-server)
            start_server_lite
            ;;
        stop)
            stop_services
            ;;
        restart)
            stop_services
            sleep 2
            start_openviking
            start_mirothinker
            start_proxy
            start_server_lite
            ;;
        status)
            show_status
            ;;
        *)
            echo "用法: $0 {start|start-openviking|start-mirothinker|start-proxy|start-server|stop|restart|status}"
            echo ""
            echo "命令说明:"
            echo "  start              - 启动 Ollama检查 + OpenViking + MiroThinker + Proxy + Server Lite"
            echo "  start-openviking   - 仅启动 OpenViking"
            echo "  start-mirothinker  - 仅启动 MiroThinker API"
            echo "  start-proxy        - 仅启动代理服务"
            echo "  start-server       - 仅启动 Server Lite"
            echo "  stop               - 停止所有服务"
            echo "  restart            - 重启所有服务"
            echo "  status             - 查看服务状态"
            echo ""
            echo "环境变量:"
            echo "  OPENVIKING_PORT      - OpenViking 端口 (默认: 9622)"
            echo "  MIROTHINKER_PORT     - MiroThinker API 端口 (默认: 8081)"
            echo "  SERVER_PORT          - Server Lite 端口 (默认: 8015)"
            echo "  PROXY_PORT           - 代理服务端口 (默认: 8016)"
            echo "  OPENVIKING_CONFIG    - OpenViking 配置文件路径"
            echo "  OLLAMA_HOST          - Ollama 服务地址 (默认: http://localhost:11434)"
            echo "  OLLAMA_EMBED_MODEL   - Ollama Embedding 模型 (默认: nomic-embed-text)"
            echo "  OLLAMA_VLM_MODEL     - Ollama VLM 模型 (默认: llava:7b)"
            exit 1
            ;;
    esac
}

main "$@"
