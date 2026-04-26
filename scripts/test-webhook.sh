#!/bin/bash
echo "Testing Feishu webhook..."
curl -s -X POST \
  -H "Content-Type: application/json" \
  -d '{"msg_type":"text","content":{"text":"🔔 LM2Claw进化系统测试消息 - 请确认收到"}}' \
  "https://open.feishu.cn/open-apis/bot/v2/hook/29f18543-dcc3-497f-b5db-74af501ef773"
echo ""
echo "Done."
