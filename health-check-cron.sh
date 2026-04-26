#!/bin/bash
# MGChat 健康检查 Cron 任务
# 每5分钟检查一次服务状态

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LOG_FILE="/var/tmp/mgchat-health-check.log"

exec >> "$LOG_FILE" 2>&1

echo ""
echo "========================================"
echo "$(date '+%Y-%m-%d %H:%M:%S') - 定时健康检查"
echo "========================================"

"$SCRIPT_DIR/health-check-daemon.sh" --check
