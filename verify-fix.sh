#!/bin/bash
echo "=========================================="
echo "  MGChat Server Lite 修复验证报告"
echo "  生成时间: $(date '+%Y-%m-%d %H:%M:%S')"
echo "=========================================="
echo ""

echo "📊 1. 服务健康状态"
echo "-------------------"
HEALTH=$(curl -s http://localhost:8015/api/health 2>/dev/null)
if [ -n "$HEALTH" ]; then
    echo "$HEALTH" | python3 -m json.tool
else
    echo "❌ 服务未响应"
fi
echo ""

echo "🔌 2. 端口监听状态"
echo "-------------------"
for port in 8015 8016 9622; do
    if nc -z -w 2 localhost $port 2>/dev/null; then
        echo "✅ 端口 $port - 监听中"
    else
        echo "❌ 端口 $port - 未监听"
    fi
done
echo ""

echo "🤖 3. Claw 配置加载情况"
echo "----------------------"
CONFIG_FILE="/mnt/workdata/soft/mgchat-server-lite/src/claw-config-lite.js"
if [ -f "$CONFIG_FILE" ]; then
    TOTAL=$(grep -c '"id":' "$CONFIG_FILE" | head -1)
    ENABLED=$(grep -A1 '"enabled": true' "$CONFIG_FILE" | grep '"id":' | wc -l)
    DISABLED=$(grep -B1 '"enabled": false' "$CONFIG_FILE" | grep '"id":' | wc -l)
    
    echo "总配置数: $TOTAL"
    echo "✅ 已启用: $ENABLED"
    echo "❌ 已禁用: $DISABLED"
    echo ""
    echo "已禁用的服务:"
    grep -B5 '"enabled": false' "$CONFIG_FILE" | grep '"name":' | sed 's/.*"name": "\(.*\)".*/  - \1/'
fi
echo ""

echo "💡 4. 可用的智能体列表"
echo "--------------------"
curl -s http://localhost:8015/api/agents 2>/dev/null | python3 -m json.tool 2>/dev/null | head -50 || echo "  (API 查询中...)"
echo ""

echo "=========================================="
echo "  验证完成"
echo "=========================================="