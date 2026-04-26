#!/usr/bin/env python3
import subprocess
import os
import time
import socket

def check_port(port):
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.settimeout(2)
    result = sock.connect_ex(('localhost', port))
    sock.close()
    return result == 0

# 启动 CLI UI
env = os.environ.copy()
env['SERVER_PORT'] = '3031'
env['HOST'] = '0.0.0.0'

print("启动 CLI UI...")
proc = subprocess.Popen(
    ['node', 'server/index.js'],
    cwd='/home/maoenping/.npm-global/lib/node_modules/@siteboon/claude-code-ui',
    env=env,
    stdout=subprocess.PIPE,
    stderr=subprocess.STDOUT,
    text=True
)

print(f"进程 PID: {proc.pid}")

# 等待启动
for i in range(15):
    time.sleep(1)
    if check_port(3031):
        print(f"端口 3031 已开放!")
        break
    print(f"等待... {i+1}")
else:
    print("端口 3031 未开放")

# 检查进程状态
poll = proc.poll()
if poll is None:
    print("进程运行中")
else:
    print(f"进程已退出，退出码: {poll}")
    # 读取输出
    try:
        output = proc.stdout.read()
        print("输出:")
        print(output[:2000])
    except:
        pass
