import urllib.request
import json

url = 'https://open.feishu.cn/open-apis/bot/v2/hook/29f18543-dcc3-497f-b5db-74af501ef773'
data = json.dumps({
    'msg_type': 'text',
    'content': {'text': '🔔 LM2Claw进化系统测试消息 - 请确认收到'}
}).encode('utf-8')

req = urllib.request.Request(url, data=data, headers={'Content-Type': 'application/json'})
try:
    with urllib.request.urlopen(req, timeout=10) as response:
        result = f'Status: {response.status}\nResponse: {response.read().decode("utf-8")}\n'
        print(result)
        with open('/mnt/mep/mgchat/server-lite/feishu_result.txt', 'w') as f:
            f.write(result)
except Exception as e:
    error = f'Error: {e}\n'
    print(error)
    with open('/mnt/mep/mgchat/server-lite/feishu_result.txt', 'w') as f:
        f.write(error)
