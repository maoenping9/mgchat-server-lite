#!/usr/bin/env python3
import urllib.request
import json
import sys

url = 'https://open.feishu.cn/open-apis/bot/v2/hook/29f18543-dcc3-497f-b5db-74af501ef773'
data = json.dumps({
    'msg_type': 'text',
    'content': {'text': '🔔 LM2Claw进化系统测试消息 - 请确认收到'}
}).encode('utf-8')

sys.stdout.write(f'Sending to: {url}\n')
sys.stdout.flush()

req = urllib.request.Request(url, data=data, headers={'Content-Type': 'application/json'})
try:
    with urllib.request.urlopen(req, timeout=10) as response:
        sys.stdout.write(f'Status: {response.status}\n')
        sys.stdout.write(f'Response: {response.read().decode("utf-8")}\n')
        sys.stdout.flush()
except Exception as e:
    sys.stdout.write(f'Error: {e}\n')
    sys.stdout.flush()
