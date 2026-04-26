#!/bin/bash
# CLI UI 启动脚本
cd /home/maoenping/.npm-global/lib/node_modules/@siteboon/claude-code-ui
export SERVER_PORT=3031
export HOST=0.0.0.0
export VITE_IS_PLATFORM=true
exec node server/index.js
