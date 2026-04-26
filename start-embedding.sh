#!/bin/bash
# Embedding 服务启动脚本
# 使用 bge-small-zh-v1.5 模型提供向量嵌入服务

set -e

# 颜色定义
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

# 配置
PROJECT_ROOT="/mnt/mep/mgchat"
EMBEDDING_SCRIPT="$PROJECT_ROOT/server/src/embedding-service.py"
VENV_PATH="$PROJECT_ROOT/rag-anything-venv"
MODEL_PATH="$PROJECT_ROOT/models/BAAI/bge-small-zh-v1.5"
PID_FILE="/tmp/embedding.pid"
LOG_FILE="/tmp/embedding.log"
DEFAULT_PORT=9997
DEFAULT_GPU=1

# 环境变量覆盖
PORT=${EMBEDDING_PORT:-$DEFAULT_PORT}
GPU=${CUDA_VISIBLE_DEVICES:-$DEFAULT_GPU}

log_info() { echo -e "${GREEN}[INFO]${NC} $1"; }
log_warn() { echo -e "${YELLOW}[WARN]${NC} $1"; }
log_error() { echo -e "${RED}[ERROR]${NC} $1"; }
log_debug() { echo -e "${BLUE}[DEBUG]${NC} $1"; }

check_port() {
    local port=$1
    nc -z localhost "$port" 2>/dev/null
    return $?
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

check_gpu() {
    if command -v nvidia-smi &> /dev/null; then
        local gpu_count=$(nvidia-smi -L 2>/dev/null | wc -l)
        if [ "$gpu_count" -gt 0 ]; then
            log_info "检测到 $gpu_count 个 GPU"
            nvidia-smi --query-gpu=index,name,memory.free --format=csv,noheader 2>/dev/null
            return 0
        fi
    fi
    log_warn "未检测到 GPU，将使用 CPU 运行"
    return 1
}

check_model() {
    if [ -d "$MODEL_PATH" ]; then
        log_info "模型已存在: $MODEL_PATH"
        return 0
    else
        log_error "模型不存在: $MODEL_PATH"
        log_info "请下载模型: "
        log_info "  cd /mnt/mep/mgchat/models"
        log_info "  git clone https://huggingface.co/BAAI/bge-small-zh-v1.5"
        return 1
    fi
}

check_venv() {
    if [ -d "$VENV_PATH" ]; then
        if [ -f "$VENV_PATH/bin/python" ]; then
            log_debug "虚拟环境已存在: $VENV_PATH"
            return 0
        fi
    fi
    log_error "虚拟环境不存在: $VENV_PATH"
    return 1
}

start_embedding() {
    log_info "启动 Embedding 服务..."
    echo ""
    
    # 检查是否已运行
    if check_port "$PORT"; then
        log_warn "Embedding 服务已在运行 (端口 $PORT)"
        
        # 检查健康状态
        local health=$(curl -s http://localhost:$PORT/health 2>/dev/null)
        if [ -n "$health" ]; then
            log_info "健康状态: $health"
        fi
        return 0
    fi
    
    # 检查依赖
    check_venv || return 1
    check_model || return 1
    check_gpu
    
    # 检查脚本
    if [ ! -f "$EMBEDDING_SCRIPT" ]; then
        log_error "Embedding 脚本不存在: $EMBEDDING_SCRIPT"
        return 1
    fi
    
    log_info "配置信息:"
    echo "  - 端口: $PORT"
    echo "  - GPU: $GPU (CUDA_VISIBLE_DEVICES)"
    echo "  - 模型: $MODEL_PATH"
    echo "  - 日志: $LOG_FILE"
    echo ""
    
    # 启动服务
    cd "$PROJECT_ROOT/server/src"
    
    export CUDA_VISIBLE_DEVICES="$GPU"
    export EMBEDDING_PORT="$PORT"
    
    nohup "$VENV_PATH/bin/python" embedding-service.py > "$LOG_FILE" 2>&1 &
    local pid=$!
    echo $pid > "$PID_FILE"
    
    log_info "服务启动中... (PID: $pid)"
    
    # 等待服务启动
    sleep 3
    if wait_for_port "$PORT" 30; then
        log_info "Embedding 服务启动成功!"
        echo ""
        
        # 验证服务
        sleep 2
        local health=$(curl -s http://localhost:$PORT/health 2>/dev/null)
        if [ -n "$health" ]; then
            log_info "健康检查: $health"
        fi
        
        echo ""
        log_info "访问地址: http://localhost:$PORT"
        log_info "API 端点: http://localhost:$PORT/v1/embeddings"
        return 0
    else
        log_error "Embedding 服务启动超时"
        log_error "请检查日志: $LOG_FILE"
        
        # 显示最后几行日志
        if [ -f "$LOG_FILE" ]; then
            echo ""
            log_info "日志最后 20 行:"
            tail -20 "$LOG_FILE"
        fi
        return 1
    fi
}

stop_embedding() {
    log_info "停止 Embedding 服务..."
    
    if [ -f "$PID_FILE" ]; then
        local pid=$(cat "$PID_FILE")
        if kill -0 "$pid" 2>/dev/null; then
            kill "$pid"
            log_info "服务已停止 (PID: $pid)"
        else
            log_warn "进程不存在 (PID: $pid)"
        fi
        rm -f "$PID_FILE"
    else
        log_warn "PID 文件不存在"
    fi
    
    # 检查端口
    if check_port "$PORT"; then
        log_warn "端口 $PORT 仍被占用，尝试强制终止..."
        pkill -f "embedding-service.py" 2>/dev/null || true
        sleep 1
    fi
    
    log_info "停止完成"
}

status_embedding() {
    echo ""
    echo "Embedding 服务状态:"
    echo "-------------------"
    
    if check_port "$PORT"; then
        echo -e "端口:   ${GREEN}运行中${NC} (端口 $PORT)"
        
        # 健康检查
        local health=$(curl -s http://localhost:$PORT/health 2>/dev/null)
        if [ -n "$health" ]; then
            echo "健康:   $health"
        fi
        
        # PID
        if [ -f "$PID_FILE" ]; then
            echo "PID:    $(cat $PID_FILE)"
        fi
        
        # 测试嵌入
        echo ""
        log_debug "测试嵌入 API..."
        local result=$(curl -s -X POST http://localhost:$PORT/v1/embeddings \
            -H "Content-Type: application/json" \
            -d '{"input": "测试"}' 2>/dev/null | head -c 200)
        if [ -n "$result" ]; then
            echo "API:    正常响应"
        else
            echo "API:    无响应"
        fi
    else
        echo -e "端口:   ${RED}未运行${NC}"
    fi
    
    echo ""
}

test_embedding() {
    log_info "测试 Embedding API..."
    echo ""
    
    if ! check_port "$PORT"; then
        log_error "服务未运行"
        return 1
    fi
    
    local test_text="${1:-这是一个测试文本}"
    
    log_info "输入: $test_text"
    echo ""
    
    local result=$(curl -s -X POST http://localhost:$PORT/v1/embeddings \
        -H "Content-Type: application/json" \
        -d "{\"input\": \"$test_text\"}" 2>/dev/null)
    
    if [ -n "$result" ]; then
        # 提取向量维度
        local dim=$(echo "$result" | python3 -c "import sys,json; d=json.load(sys.stdin); print(len(d['data'][0]['embedding']))" 2>/dev/null)
        if [ -n "$dim" ]; then
            log_info "成功! 向量维度: $dim"
            echo ""
            echo "响应预览:"
            echo "$result" | python3 -c "import sys,json; d=json.load(sys.stdin); print(f'  模型: {d.get(\"model\",\"unknown\")}'); print(f'  维度: {len(d[\"data\"][0][\"embedding\"])}'); print(f'  向量前5: {d[\"data\"][0][\"embedding\"][:5]}')" 2>/dev/null
        else
            echo "$result" | head -c 500
        fi
    else
        log_error "API 请求失败"
        return 1
    fi
}

usage() {
    echo "用法: $0 {start|stop|restart|status|test}"
    echo ""
    echo "命令:"
    echo "  start   - 启动 Embedding 服务"
    echo "  stop    - 停止 Embedding 服务"
    echo "  restart - 重启 Embedding 服务"
    echo "  status  - 查看服务状态"
    echo "  test    - 测试嵌入 API"
    echo ""
    echo "环境变量:"
    echo "  EMBEDDING_PORT     - 服务端口 (默认: $DEFAULT_PORT)"
    echo "  CUDA_VISIBLE_DEVICES - GPU 编号 (默认: $DEFAULT_GPU)"
    echo ""
    echo "示例:"
    echo "  $0 start                    # 使用默认配置启动"
    echo "  EMBEDDING_PORT=9998 $0 start  # 指定端口启动"
    echo "  CUDA_VISIBLE_DEVICES=0 $0 start  # 使用 GPU 0"
    echo "  $0 test \"你好世界\"           # 测试嵌入"
}

main() {
    case "${1:-}" in
        start)
            start_embedding
            ;;
        stop)
            stop_embedding
            ;;
        restart)
            stop_embedding
            sleep 2
            start_embedding
            ;;
        status)
            status_embedding
            ;;
        test)
            test_embedding "${2:-}"
            ;;
        *)
            usage
            exit 1
            ;;
    esac
}

main "$@"
