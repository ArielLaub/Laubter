#!/bin/bash
# Deploy Laubter (server + frontend). Default: both cluster nodes, standby first.
# One node only: ./scripts/deploy.sh 192.168.50.2
set -euo pipefail

export NVM_DIR="$HOME/.nvm"
[ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"
nvm use 22 > /dev/null 2>&1 || true

NODES=("$@"); [ ${#NODES[@]} -gt 0 ] || NODES=(192.168.50.3 192.168.50.2)
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"
REMOTE_DIR="/usr/share/laubter"
LEGACY_DIR="/usr/share/laubter-v2"

echo "=== Laubter deploy to ${NODES[*]} ==="

# Build server
echo "[1/5] Building server..."
cd "$ROOT_DIR/server"
npm run build 2>&1 | tail -1

# Build frontend
echo "[2/5] Building frontend..."
cd "$ROOT_DIR/frontend"
npm run build 2>&1 | tail -1

for ROUTER in "${NODES[@]}"; do
echo "--- ${ROUTER} ---"
# Upload
echo "[3/5] Uploading..."
# Replace static/ wholesale so stale hashed assets from older builds don't pile up
ssh "root@${ROUTER}" "rm -rf ${REMOTE_DIR}/static.new && mkdir -p ${REMOTE_DIR}/static.new"
scp -O "$ROOT_DIR/server/dist/server.mjs" "root@${ROUTER}:${REMOTE_DIR}/server.mjs"
scp -O -r "$ROOT_DIR/frontend/build/"* "root@${ROUTER}:${REMOTE_DIR}/static.new/"
ssh "root@${ROUTER}" "rm -rf ${REMOTE_DIR}/static && mv ${REMOTE_DIR}/static.new ${REMOTE_DIR}/static"

# Install Ookla Speedtest CLI if not present
echo "[4/5] Checking speedtest CLI..."
ssh "root@${ROUTER}" "
if [ ! -x /usr/local/bin/speedtest ]; then
    echo 'Installing Ookla Speedtest CLI...'
    cd /tmp
    wget -qO speedtest.tgz https://install.speedtest.net/app/cli/ookla-speedtest-1.2.0-linux-aarch64.tgz
    tar xzf speedtest.tgz speedtest
    mv speedtest /usr/local/bin/speedtest
    chmod +x /usr/local/bin/speedtest
    rm -f speedtest.tgz
    echo 'Speedtest CLI installed'
else
    echo 'Speedtest CLI already installed'
fi
"

# Node: /usr/local/bin/node where it fits; small disks keep it gzipped and unpack to RAM
ssh "root@${ROUTER}" "[ -x /usr/local/bin/node ] || [ -f /usr/local/lib/node.gz ]" || { echo "No Node.js on ${ROUTER}, see SETUP.md"; exit 1; }

# Install init.d service + restart
echo "[5/5] Installing service..."
ssh "root@${ROUTER}" "
# Create init.d service script
cat > /etc/init.d/laubter <<'INITEOF'
#!/bin/sh /etc/rc.common
START=99
STOP=10
USE_PROCD=1

start_service() {
    NODE=/usr/local/bin/node
    if [ ! -x \$NODE ]; then
        NODE=/tmp/laubter-node
        [ -x \$NODE ] || { gunzip -c /usr/local/lib/node.gz > \$NODE.tmp && chmod 755 \$NODE.tmp && mv \$NODE.tmp \$NODE; }
    fi
    procd_open_instance
    procd_set_param command \$NODE ${REMOTE_DIR}/server.mjs
    procd_set_param env STATIC_DIR=${REMOTE_DIR}/static PORT=3001
    procd_set_param stdout 1
    procd_set_param stderr 1
    procd_set_param respawn 3600 5 5
    procd_close_instance
}
INITEOF
chmod +x /etc/init.d/laubter

# Enable on boot + restart now
/etc/init.d/laubter enable
/etc/init.d/laubter restart

# Remove the pre-rename install dir (was /usr/share/laubter-v2)
rm -rf ${LEGACY_DIR}
sleep 2

# Verify
if ps | grep 'server.mjs' | grep -v grep > /dev/null; then
    echo 'Server running on port 3001 (auto-start enabled)'
else
    echo 'FAILED to start! Log:'
    logread -e laubter | tail -10
fi
"

done

echo ""
echo "=== Done! ==="
echo "UI:   http://192.168.50.1:3001"
echo "API:  http://192.168.50.1:3001/api/plugins"
echo "WS:   ws://192.168.50.1:3001/ws"
