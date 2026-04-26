#!/bin/bash
echo "=== 飞书 Webhook 测试 ==="
echo ""

echo "1. 测试网络连接..."
ping -c 1 open.feishu.cn 2>/dev/null && echo "✓ 网络可达" || echo "✗ 网络不可达"

echo ""
echo "2. 发送飞书消息..."
RESPONSE=$(curl -s -w "\n%{http_code}" -X POST \
  -H "Content-Type: application/json" \
  -d '{"msg_type":"text","content":{"text":"🔔 LM2Claw进化系统测试消息 - 请确认收到"}}' \
  "https://open.feishu.cn/open-apis/bot/v2/hook/29f18543-dcc3-497f-b5db-74af501ef773")

HTTP_CODE=$(echo "$RESPONSE" | tail -1)
BODY=$(echo "$RESPONSE" | head -n -1)

echo "HTTP 状态码: $HTTP_CODE"
echo "响应内容: $BODY"

if [ "$HTTP_CODE" = "200" ]; then
  echo ""
  echo "✅ 消息发送成功！请检查飞书群是否收到消息。"
else
  echo ""
  echo "❌ 消息发送失败！"
fi
