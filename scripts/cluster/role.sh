#!/bin/sh
# /etc/keepalived/role.sh, same on both routers: keepalived notify_master/backup/fault/stop.
# Only the gateway (VIP) holder serves DHCP and IPv6 announcements, runs WireGuard and dials
# PPPoE: the ONT is on a WAN VLAN shared by both routers.
#
# keepalived can run notify scripts concurrently and out of order (at boot: master, then
# backup, within the same second), so run one at a time and act on what this router is
# now, not on $1. Otherwise a late "master" can leave the standby dialed in.
exec 9>/tmp/ha-role.lock
flock 9
VIP=$(uci -q get laubter.cluster.vip)
if [ -n "$VIP" ] && ip -4 addr show br-lan | grep -q "inet $VIP/"; then ROLE=master; else ROLE=backup; fi
logger -t ha-role "role: $ROLE (notify: $1)"
/etc/keepalived/led.sh "$ROLE"
case "$ROLE" in
 master)
  /etc/laubter.d/peer-route.sh # drop the route through the other router first: no loop while dialing
  ifup wan
  /etc/init.d/dnsmasq restart # slow (checks for other DHCP servers): after the WAN is on its way
  [ -x /etc/init.d/odhcpd ] && /etc/init.d/odhcpd restart
  ubus call network.interface.wg0 up ;;
 backup)
  ifdown wan
  /etc/laubter.d/peer-route.sh
  /etc/init.d/dnsmasq stop
  [ -x /etc/init.d/odhcpd ] && /etc/init.d/odhcpd stop
  ubus call network.interface.wg0 down ;;
esac
conntrack -F >/dev/null 2>&1 # state from the old role (NAT, routes) would keep running flows on the wrong path
# dropbear (DirectInterface lan) goes deaf after a LAN bounce; a restart keeps open sessions
/etc/init.d/dropbear restart
