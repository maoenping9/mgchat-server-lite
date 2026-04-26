#!/bin/bash
# Run AutoResearch training experiment on GPU 1 (RTX 3090 Ti)
# Usage: ./run-training.sh [time_budget_seconds]

set -e

cd /mnt/mep/mgchat/server-lite/autoresearch

TIME_BUDGET=${1:-300}
DEVICE_BATCH_SIZE=${2:-32}

echo "========================================"
echo "AutoResearch Training Experiment"
echo "========================================"
echo "GPU: 1 (RTX 3090 Ti - 24GB)"
echo "Time Budget: ${TIME_BUDGET}s"
echo "Batch Size: ${DEVICE_BATCH_SIZE}"
echo "========================================"

# Check GPU
echo "GPU Status:"
nvidia-smi -i 1 --query-gpu=name,memory.total,memory.free,utilization.gpu --format=csv
echo ""

# Run training (CUDA_DEVICE_ORDER=PCI_BUS_ID is required for correct GPU selection)
echo "Starting training..."
CUDA_DEVICE_ORDER=PCI_BUS_ID CUDA_VISIBLE_DEVICES=1 TIME_BUDGET=$TIME_BUDGET DEVICE_BATCH_SIZE=$DEVICE_BATCH_SIZE .venv/bin/python train.py

echo ""
echo "========================================"
echo "Training Complete"
echo "========================================"
