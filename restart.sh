#!/bin/bash
cd /mnt/workdata/soft/mgchat-server-lite

echo "=== Step 1: Stop old processes ===" > /tmp/restart.log
pkill -9 -f "mgchat-server-lite" 2>> /tmp/restart.log
pkill -9 -f "server-proxy-lite" 2>> /tmp/restart.log
rm -f /tmp/mgchat-server-lite.pid
echo "Done" >> /tmp/restart.log

echo "=== Step 2: Clean ports ===" >> /tmp/restart.log
fuser -k 8015/tcp 2>> /tmp/restart.log
fuser -k 8016/tcp 2>> /tmp/restart.log
echo "Done" >> /tmp/restart.log

echo "=== Step 3: Start server ===" >> /tmp/restart.log
rm -f logs/server-lite.log
nohup node src/mgchat-server-lite.js > logs/server-lite.log 2>&1 &
NEW_PID=$!
echo $NEW_PID > /tmp/mgchat-server-lite.pid
echo "New PID: $NEW_PID" >> /tmp/restart.log

echo "=== Step 4: Wait 5 seconds ===" >> /tmp/restart.log
sleep 5

echo "=== Step 5: Check process ===" >> /tmp/restart.log
ps aux | grep "mgchat-server-lite" | grep -v grep >> /tmp/restart.log 2>&1 || echo "No process found" >> /tmp/restart.log

echo "=== Step 6: Check Evolution logs ===" >> /tmp/restart.log
grep -i "evolution\|sandbox" logs/server-lite.log >> /tmp/restart.log 2>&1 || echo "No evolution logs" >> /tmp/restart.log

echo "=== Done ===" >> /tmp/restart.log
