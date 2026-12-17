# Reproducible container image for fold-server + Boltz-2 (GPU/CPU)
# Build from the repository root:
#   docker build -f server/Dockerfile -t fold-server:latest .
# Run on a multi-GPU lab server:
#   docker run --gpus all -p 8765:8765 -v fold-data:/data fold-server:latest \
#     start --host 0.0.0.0 --data-dir /data --gpus 0,1 --no-emergency-updates

FROM oven/bun:1.4.2-debian AS builder
WORKDIR /src
COPY package.json bun.lock tsconfig.json ./
COPY utils ./utils
COPY server ./server
RUN cd server && bun run build

FROM nvidia/cuda:12.4.1-runtime-ubuntu22.04
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 python3-venv python3-pip ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*

RUN python3 -m venv /opt/boltz-env \
    && /opt/boltz-env/bin/pip install --no-cache-dir --upgrade pip \
    && /opt/boltz-env/bin/pip install --no-cache-dir boltz==2.2.1 torch==2.6.0

COPY --from=builder /src/server/dist/fold-server /usr/local/bin/fold-server
RUN chmod +x /usr/local/bin/fold-server

VOLUME ["/data"]
EXPOSE 8765

ENTRYPOINT ["/usr/local/bin/fold-server"]
CMD ["start", "--host", "0.0.0.0", "--data-dir", "/data", "--boltz", "/opt/boltz-env/bin/boltz", "--max-memory", "off", "--no-emergency-updates"]
