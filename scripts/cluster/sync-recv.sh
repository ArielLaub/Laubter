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
[ -s dhcp ] && [ -s laubter ] && [ -s AdGuardHome.yaml ] && [ -s firewall ] && [ -s wg.part ] || fail "incomplete archive"
for f in *; do [ -f "$f" ] && [ ! -L "$f" ] || fail "unexpected file type"; done
uci -q -c "$D" show dhcp >/dev/null && uci -q -c "$D" show laubter >/dev/null && uci -q -c "$D" show firewall >/dev/null || fail "invalid UCI"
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

# WireGuard: replace only the wg0 sections, and keep wg0 down until this router is active
U="uci -q -c $D -t $D/.delta"; mkdir "$D/.delta"
LAN=$(uci -q get network.lan.ipaddr); WGOLD=$(uci export network | awk '/^config /{p=0} /^config interface .wg0.$/||/^config wireguard_wg0/{p=1} p' | sha256sum)
cp /etc/config/network "$D/network"
$U delete network.wg0
while $U delete network.@wireguard_wg0[0]; do :; done
$U commit network
{ echo; cat "$D/wg.part"; } >> "$D/network"
$U set network.wg0.auto='0'; $U commit network
[ "$($U get network.lan.ipaddr)" = "$LAN" ] && [ -n "$LAN" ] && [ "$($U get network.wg0.proto)" = wireguard ] && [ -n "$($U get network.wg0.private_key)" ] || fail "invalid WireGuard config"
WGNEW=$(uci -c "$D" export network | awk '/^config /{p=0} /^config interface .wg0.$/||/^config wireguard_wg0/{p=1} p' | sha256sum)

# Firewall: same as main, plus this router's own wan6. Tested first, put back if it does not compile
if uci -q get network.wan6 >/dev/null; then
  i=0; while n=$($U get firewall.@zone[$i].name); do
    [ "$n" = wan ] && case " $($U get firewall.@zone[$i].network) " in *" wan6 "*) ;; *) $U add_list firewall.@zone[$i].network='wan6' ;; esac
    i=$((i+1)); done
  $U commit firewall
fi
LANIN=; i=0; while n=$($U get firewall.@zone[$i].name); do [ "$n" = lan ] && LANIN=$($U get firewall.@zone[$i].input); i=$((i+1)); done
[ "$LANIN" = ACCEPT ] || fail "firewall would block the LAN side"
if ! cmp -s "$D/firewall" /etc/config/firewall; then
  cp /etc/config/firewall "$D/firewall.old"; cp "$D/firewall" /etc/config/firewall
  if fw4 check >/dev/null 2>&1; then /etc/init.d/firewall reload >/dev/null 2>&1
  else cp "$D/firewall.old" /etc/config/firewall; fail "firewall rules do not compile"; fi
fi
[ "$WGOLD" = "$WGNEW" ] || { cp "$D/network" /etc/config/network.new && chmod 600 /etc/config/network.new && mv /etc/config/network.new /etc/config/network || fail "cannot write network"; }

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
