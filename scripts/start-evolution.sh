#!/bin/bash
# LM2Claw Evolution System Startup Script
# Uses GPU 1 (RTX 3090 Ti) for training

set -e

cd /mnt/mep/mgchat/server-lite

# Load environment
export $(grep -v '^#' .env.evolution | xargs)

echo "========================================"
echo "LM2Claw Evolution System Startup"
echo "========================================"
echo "GPU Device: $CUDA_VISIBLE_DEVICES"
echo "Evolution Enabled: $EVOLUTION_ENABLED"
echo "========================================"

# Verify GPU
echo "Checking GPU availability..."
nvidia-smi -i $CUDA_VISIBLE_DEVICES --query-gpu=name,memory.total,memory.free --format=csv

# Verify ClawFeed
echo ""
echo "Checking ClawFeed service..."
if curl -s http://127.0.0.1:8767/health > /dev/null 2>&1; then
    echo "✓ ClawFeed is running"
else
    echo "✗ ClawFeed is not running. Starting..."
    cd /mnt/mep/mgchat/clawfeed && npm start &
    sleep 3
fi

# Verify MGChat Server
echo ""
echo "Checking MGChat Server..."
if curl -s http://localhost:8015/api/health > /dev/null 2>&1; then
    echo "✓ MGChat Server is running"
else
    echo "✗ MGChat Server is not running"
fi

# Check training data
echo ""
echo "Checking training data..."
DATA_DIR="$HOME/.cache/autoresearch/data"
if [ -d "$DATA_DIR" ]; then
    SHARD_COUNT=$(ls -1 $DATA_DIR/*.parquet 2>/dev/null | wc -l)
    echo "✓ Training data: $SHARD_COUNT shards available"
else
    echo "! Training data not found. Run: cd autoresearch && uv run python prepare.py"
fi

echo ""
echo "========================================"
echo "Evolution System Ready"
echo "========================================"
echo "Commands:"
echo "  /evolution status   - View system status"
echo "  /evolution discover - Trigger discovery"
echo "  /direction <title>  - Add user direction"
echo "========================================"
