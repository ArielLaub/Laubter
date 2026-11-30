#!/bin/sh
# Standby router: forced command for main's sync key. Reads a tar on stdin.
VIP=192.168.50.1
fail() { echo "fail: $1"; logger -t laubter-sync "refused: $1"; exit 1; }
ip addr show br-lan | grep -q "inet $VIP/" && fail "this router is active"
D=$(mktemp -d) || fail "no temp dir"
trap 'rm -rf "$D"' EXIT
umask 077
tar -C "$D" -xf - 2>/dev/null
cd "$D" || fail "bad archive"
[ -s dhcp ] && [ -s laubter ] && [ -s AdGuardHome.yaml ] || fail "incomplete archive"
for f in *; do [ -f "$f" ] && [ ! -L "$f" ] || fail "unexpected file type"; done
uci -q -c "$D" show dhcp >/dev/null && uci -q -c "$D" show laubter >/dev/null || fail "invalid UCI"
AdGuardHome --check-config -c "$D/AdGuardHome.yaml" >/dev/null 2>&1 || fail "invalid AdGuard config"

# DHCP: same as main, but the standby never announces IPv6
uci -q -c "$D" batch <<U
set dhcp.lan.ra='disabled'
set dhcp.lan.dhcpv6='disabled'
set dhcp.lan.ignore='0'
commit dhcp
U
# Laubter: keep this node's own cluster section
for o in vip peer self; do
  uci -q -c "$D" set laubter.cluster=cluster; uci -q -c "$D" set laubter.cluster.$o="$(uci -q get laubter.cluster.$o)"
done
uci -q -c "$D" commit laubter

cp "$D/dhcp" /etc/config/dhcp.new && mv /etc/config/dhcp.new /etc/config/dhcp || fail "cannot write dhcp"
cmp -s "$D/laubter" /etc/config/laubter || { cp "$D/laubter" /etc/config/laubter; R=1; }
for f in ddns_token mqtt_secret mesh_secret; do
  [ -f "$D/laubter_$f" ] && { cmp -s "$D/laubter_$f" /etc/laubter_$f || { cp "$D/laubter_$f" /etc/laubter_$f; chmod 600 /etc/laubter_$f; R=1; }; }
done
H=$(sha256sum < "$D/AdGuardHome.yaml")
if [ "$H" != "$(cat /etc/adguardhome/.synced 2>/dev/null)" ]; then
  # stop first: stopping writes the old RAM copy over /etc
  /etc/init.d/adguardhome stop; cp "$D/AdGuardHome.yaml" /etc/adguardhome/AdGuardHome.yaml; /etc/init.d/adguardhome start
  echo "$H" > /etc/adguardhome/.synced
fi
[ -z "$R" ] || /etc/init.d/laubter restart
logger -t laubter-sync "settings received"
echo ok
