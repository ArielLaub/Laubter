#!/bin/sh
# keepalived track script, same on both routers (/etc/keepalived/wan_check.sh).
# Only the active router dials PPPoE (role.sh: ifup/ifdown wan), so:
# - WAN up: good when the next hop answers through the WAN device
# - WAN down (standby, or still dialing): good when the ISP answers PPPoE discovery
#   on the WAN port. No session is made; probed at most every 30s.
S=$(ifstatus wan 2>/dev/null)
if [ "$(echo "$S" | jsonfilter -e '@.up')" = true ]; then
  D=$(echo "$S" | jsonfilter -e '@.l3_device')
  GW=$(echo "$S" | jsonfilter -e '@.route[@.target="0.0.0.0"].nexthop' | head -1)
  [ -n "$D" ] && [ -n "$GW" ] && ping -I "$D" -c1 -W1 "$GW" >/dev/null 2>&1
  exit
fi
DEV=$(uci -q get network.wan.device); C=/tmp/wan_check.pado
[ -n "$DEV" ] || exit 1
ip link set "$DEV" up 2>/dev/null # normally held up by network.wanlink; ifdown wan alone would leave it down
[ "$(cat /sys/class/net/$DEV/carrier 2>/dev/null)" = 1 ] || exit 1
if [ -f $C ] && [ $(( $(date +%s) - $(date -r $C +%s) )) -lt 30 ]; then [ "$(cat $C)" = ok ]; exit; fi
pppoe-discovery -I "$DEV" -t 1 -a 1 -Q >/dev/null 2>&1 && echo ok > $C || echo fail > $C
[ "$(cat $C)" = ok ]
