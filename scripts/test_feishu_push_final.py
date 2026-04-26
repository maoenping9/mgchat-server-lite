#!/usr/bin/env python3
import urllib.request
import json
import sys

# 配置文件中的正确 URL
url = 'https://open.feishu.cn/open-apis/bot/v2/hook/29f18543-dcc3-497f-b5db-74af501ef773'

payload = {
    'msg_type': 'text',
    'content': { 
        'text': '''🔔 LM2Claw 进化系统状态报告

✅ 飞书推送测试成功

系统配置：
• GPU: RTX 3090 Ti (GPU 1)
• ClawFeed: 运行中
• MGChat: 运行中

定时任务：
• 07:00/18:00 审批推送
• 每6小时 GitHub/新闻扫描
• 02:00 GPU训练实验'''
    }
}

print('=== 测试飞书 Webhook ===')
print(f'URL: {url}')

data = json.dumps(payload).encode('utf-8')
req = urllib.request.Request(url, data=data, headers={'Content-Type': 'application/json'})

try:
    with urllib.request.urlopen(req, timeout=10) as response:
        result = response.read().decode('utf-8')
        print(f'\nStatus: {response.status}')
        print(f'Response: {result}')
        
        # 保存结果
        with open('/mnt/mep/mgchat/server-lite/feishu_test_result.json', 'w') as f:
            f.write(result)
        
        result_data = json.loads(result)
        if result_data.get('StatusCode') == 0 or result_data.get('code') == 0:
            print('\n✅ 消息发送成功！请检查飞书群是否收到消息。')
            sys.exit(0)
        else:
            print('\n❌ 消息发送失败！')
            sys.exit(1)
except Exception as e:
    print(f'\n❌ 请求错误: {e}')
    with open('/mnt/mep/mgchat/server-lite/feishu_test_result.json', 'w') as f:
        f.write(json.dumps({'error': str(e)}))
    sys.exit(1)
