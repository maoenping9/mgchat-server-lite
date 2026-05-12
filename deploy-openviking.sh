#!/bin/bash
# OpenViking 部署脚本 - 方案A: 统一管理模式
set -e

# 颜色定义
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m'

log_info() { echo -e "${GREEN}[INFO]${NC} $1"; }
log_warn() { echo -e "${YELLOW}[WARN]${NC} $1"; }
log_error() { echo -e "${RED}[ERROR]${NC} $1"; }

# 基础路径配置
BASE_DIR="/mnt/workdata/soft"
MGCHAT_DIR="$BASE_DIR/mgchat-server-lite"
OPENVIKING_PROG_DIR="$BASE_DIR/openviking"
OPENVIKING_DATA_DIR="$BASE_DIR/storage/openviking-data"

echo "=========================================="
echo "  OpenViking 部署工具"
echo "  部署模式: 统一管理 (方案 A)"
echo "=========================================="
echo ""

# 1️⃣ 检查前置条件
log_info "检查前置条件..."

if [ ! -d "$MGCHAT_DIR" ]; then
    log_error "mgchat-server-lite 目录不存在: $MGCHAT_DIR"
    exit 1
fi

if ! command -v python3 &> /dev/null; then
    log_error "Python3 未安装"
    exit 1
fi

if ! command -v pip3 &> /dev/null; then
    log_error "pip3 未安装"
    exit 1
fi

log_info "前置条件检查通过 ✓"

# 2️⃣ 创建目录结构
log_info "创建目录结构..."

mkdir -p "$OPENVIKING_DATA_DIR"
mkdir -p "$OPENVIKING_PROG_DIR"

log_info "目录创建完成:"
echo "  - 程序目录: $OPENVIKING_PROG_DIR"
echo "  - 数据目录: $OPENVIKING_DATA_DIR"

# 3️⃣ 安装 OpenViking
log_info "安装 OpenViking..."

if [ -d "$OPENVIKING_PROG_DIR" ] && [ -f "$OPENVIKING_PROG_DIR/setup.py" ]; then
    log_warn "检测到本地源码,使用开发模式安装..."
    cd "$OPENVIKING_PROG_DIR"
    pip3 install -e .
else
    log_info "使用 pip 全局安装..."
    pip3 install openviking
fi

log_info "OpenViking 安装完成 ✓"

# 4️⃣ 更新配置文件
log_info "更新配置文件..."

OV_CONF="$MGCHAT_DIR/ov.conf"

if [ ! -f "$OV_CONF" ]; then
    log_warn "ov.conf 不存在,从示例复制..."
    if [ -f "$MGCHAT_DIR/ov.conf.example" ]; then
        cp "$MGCHAT_DIR/ov.conf.example" "$OV_CONF"
    else
        log_error "无法找到 ov.conf.example"
        exit 1
    fi
fi

# 备份原配置
cp "$OV_CONF" "${OV_CONF}.backup.$(date +%Y%m%d_%H%M%S)"

# 更新路径 (使用 sed 替换)
if grep -q "/mnt/mep/mgchat" "$OV_CONF"; then
    log_info "检测到旧路径 (/mnt/mep/mgchat),正在更新..."
    sed -i "s|/mnt/mep/mgchat/storage/openviking-data|$OPENVIKING_DATA_DIR|g" "$OV_CONF"
    log_info "路径已更新为: $OPENVIKING_DATA_DIR"
elif grep -q '"path":' "$OV_CONF"; then
    log_info "更新现有路径..."
    sed -i 's|"path": "[^"]*"|"path": "'"$OPENVIKING_DATA_DIR"'"|g' "$OV_CONF"
fi

log_info "配置文件已更新 ✓"

# 5️⃣ 更新启动脚本 (可选)
log_info "检查启动脚本..."

START_SH="$MGCHAT_DIR/start.sh"

if [ -f "$START_SH" ]; then
    # 检查是否需要更新 OPENVIKING_DATA_PATH
    if grep -q 'OPENVIKING_DATA_PATH=\${OPENVIKING_DATA_PATH:-"\$PROJECT_ROOT/storage/openviking-data"}' "$START_SH"; then
        log_info "更新 start.sh 中的默认数据路径..."
        sed -i 's|OPENVIKING_DATA_PATH=\${OPENVIKING_DATA_PATH:-"\$PROJECT_ROOT/storage/openviking-data"}|OPENVIKING_DATA_PATH=\${OPENVIKING_DATA_PATH:-"'"$OPENVIKING_DATA_DIR"'"}|g' "$START_SH"
        log_info "start.sh 已更新 ✓"
    fi
fi

# 6️⃣ 验证安装
log_info "验证 OpenViking 安装..."

if python3 -c "import openviking" 2>/dev/null; then
    log_info "OpenViking Python 模块导入成功 ✓"
else
    log_warn "OpenViking 模块导入失败,请检查安装"
fi

if command -v openviking-server &> /dev/null || python3 -m openviking --help &> /dev/null 2>&1; then
    log_info "OpenViking CLI 命令可用 ✓"
else
    log_warn "OpenViking CLI 命令不可用 (可能不影响功能)"
fi

# 7️⃣ 显示部署摘要
echo ""
echo "=========================================="
echo "  ✅ OpenViking 部署完成!"
echo "=========================================="
echo ""
echo "📁 部署位置:"
echo "  程序目录: $OPENVIKING_PROG_DIR"
echo "  数据目录: $OPENVIKING_DATA_DIR"
echo "  配置文件: $OV_CONF"
echo ""
echo "🚀 启动命令:"
echo "  cd $MGCHAT_DIR"
echo "  ./start.sh start-openviking   # 仅启动 OpenViking"
echo "  ./start.sh start               # 启动所有服务"
echo ""
echo "📊 磁盘使用:"
du -sh "$OPENVIKING_PROG_DIR" 2>/dev/null || echo "  程序目录: (空)"
du -sh "$OPENVIKING_DATA_DIR" 2>/dev/null || echo "  数据目录: (空)"
echo ""
echo "💡 提示:"
echo "  - 配置文件已备份为: ${OV_CONF}.backup.*"
echo "  - 首次启动会自动初始化数据库"
echo "  - 数据目录会随着使用逐渐增大"
echo ""
echo "=========================================="