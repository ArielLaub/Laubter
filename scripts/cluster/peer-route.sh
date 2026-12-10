#!/bin/sh
# /etc/laubter.d/peer-route.sh, same on both routers. Run by role.sh and 99-ha-standby.
# The standby reaches the internet through the active router (time, updates, AdGuard lists).
# Only the standby may have this route: on the active router it would send traffic
# back to the standby whenever its own WAN is down, and the two would loop it.
PEER=$(uci -q get laubter.cluster.peer); VIP=$(uci -q get laubter.cluster.vip)
[ -n "$PEER" ] && [ -n "$VIP" ] || exit 0
if ip -4 addr show br-lan | grep -q "inet $VIP/"; then
  ip route del default via "$PEER" dev br-lan metric 100 2>/dev/null
else
  ip route replace default via "$PEER" dev br-lan metric 100
fi
exit 0
