#!/bin/bash
#SBATCH --job-name=fold-server
#SBATCH --partition=gpu
#SBATCH --gres=gpu:2
#SBATCH --cpus-per-task=16
#SBATCH --mem=64G
#SBATCH --time=24:00:00
#SBATCH --output=fold-server-%j.log

# Example Slurm batch script launching fold-server across allocated GPUs.
# Connect from your workstation via SSH tunnel:
#   ssh -L 8765:localhost:8765 -L 8766:localhost:8766 <compute-node>

set -euo pipefail

DATA_DIR="${SCRATCH:-$HOME}/fold-server-data"
BOLTZ_BIN="${HOME}/boltz-env/bin/boltz"
GPUS="${CUDA_VISIBLE_DEVICES:-0,1}"

mkdir -p "$DATA_DIR"

exec fold-server start \
  --data-dir "$DATA_DIR" \
  --boltz "$BOLTZ_BIN" \
  --gpus "$GPUS" \
  --max-memory off \
  --no-emergency-updates
