#!/bin/sh
# Standby router: forced command for the other router's sync key. Same script on both.
# Reads a tar on stdin, or answers "health" (used before the nightly return).
VIP=$(uci -q get laubter.cluster.vip)
fail() { echo "fail: $1"; logger -t laubter-sync "refused: $1"; exit 1; }
[ -n "$VIP" ] || fail "not a cluster node"
if [ "$SSH_ORIGINAL_COMMAND" = health ]; then
  pidof keepalived >/dev/null && /etc/keepalived/wan_check.sh && pidof AdGuardHome >/dev/null && echo healthy || echo unhealthy
  exit 0
fi
ip addr show br-lan | grep -q "inet $VIP/" && fail "this router is active"
D=$(mktemp -d) || fail "no temp dir"
trap 'rm -rf "$D"' EXIT
umask 077
tar -C "$D" -xf - 2>/dev/null
cd "$D" || fail "bad archive"
[ -s dhcp ] && [ -s laubter ] && [ -s AdGuardHome.yaml ] && [ -s firewall ] && [ -s wg.part ] || fail "incomplete archive"
for f in *; do [ -f "$f" ] && [ ! -L "$f" ] || fail "unexpected file type"; done
uci -q -c "$D" show dhcp >/dev/null && uci -q -c "$D" show laubter >/dev/null && uci -q -c "$D" show firewall >/dev/null || fail "invalid UCI"
NOTE=
# A newer AdGuard's settings cannot be read by an older one: leave ours alone
AGOUT=$(AdGuardHome --check-config -c "$D/AdGuardHome.yaml" 2>&1) || case "$AGOUT" in
  *"unknown current schema version"*) NOTE=" (AdGuard skipped: this router's AdGuard is older)" ;;
  *) fail "invalid AdGuard config" ;;
esac

# DHCP: shared, but each router keeps its own IPv6 role
for o in ra dhcpv6 ignore; do
  v=$(uci -q get dhcp.lan.$o); [ -n "$v" ] && uci -q -c "$D" set dhcp.lan.$o="$v" || uci -q -c "$D" delete dhcp.lan.$o
done
uci -q -c "$D" commit dhcp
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

# Firewall: shared, with wan6 only where this router has it. Tested first, put back if it does not compile
i=0; while n=$($U get firewall.@zone[$i].name); do
    if [ "$n" = wan ]; then
      $U del_list firewall.@zone[$i].network='wan6'
      uci -q get network.wan6 >/dev/null && $U add_list firewall.@zone[$i].network='wan6'
    fi
  i=$((i+1)); done
$U commit firewall
LANIN=; i=0; while n=$($U get firewall.@zone[$i].name); do [ "$n" = lan ] && LANIN=$($U get firewall.@zone[$i].input); i=$((i+1)); done
[ "$LANIN" = ACCEPT ] || fail "firewall would block the LAN side"
if ! cmp -s "$D/firewall" /etc/config/firewall; then
  cp /etc/config/firewall "$D/firewall.old"; cp "$D/firewall" /etc/config/firewall
  if fw4 check >/dev/null 2>&1; then /etc/init.d/firewall reload >/dev/null 2>&1; R=1
  else cp "$D/firewall.old" /etc/config/firewall; fail "firewall rules do not compile"; fi
fi
[ "$WGOLD" = "$WGNEW" ] || { cp "$D/network" /etc/config/network.new && chmod 600 /etc/config/network.new && mv /etc/config/network.new /etc/config/network || fail "cannot write network"; R=1; }

cmp -s "$D/dhcp" /etc/config/dhcp || R=1 # Laubter caches config files
cp "$D/dhcp" /etc/config/dhcp.new && mv /etc/config/dhcp.new /etc/config/dhcp || fail "cannot write dhcp"
cmp -s "$D/laubter" /etc/config/laubter || { cp "$D/laubter" /etc/config/laubter; R=1; }
for f in ddns_token mqtt_secret mesh_secret; do
  [ -f "$D/laubter_$f" ] && { cmp -s "$D/laubter_$f" /etc/laubter_$f || { cp "$D/laubter_$f" /etc/laubter_$f; chmod 600 /etc/laubter_$f; R=1; }; }
done
for f in peer_*.key peer_*.psk; do
  [ -f "$D/$f" ] || continue
  case "$f" in *[!A-Za-z0-9_.]*) continue ;; esac
  cmp -s "$D/$f" "/etc/wireguard/$f" || { mkdir -p /etc/wireguard; cp "$D/$f" "/etc/wireguard/$f"; chmod 600 "/etc/wireguard/$f"; }
done
H=$(sha256sum < "$D/AdGuardHome.yaml")
if [ -z "$NOTE" ] && [ "$H" != "$(cat /etc/adguardhome/.synced 2>/dev/null)" ]; then
  # stop first: stopping writes the old RAM copy over /etc
  /etc/init.d/adguardhome stop; cp "$D/AdGuardHome.yaml" /etc/adguardhome/AdGuardHome.yaml; /etc/init.d/adguardhome start
  echo "$H" > /etc/adguardhome/.synced
fi
[ -z "$R" ] || /etc/init.d/laubter restart
logger -t laubter-sync "settings received$NOTE"
echo "ok$NOTE"
