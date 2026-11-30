#!/bin/sh
# Main router: push settings to the standby when they change. Run by cron.
# Only the VIP holder sends, so a standby never overwrites the active router.
PEER=192.168.50.3; VIP=192.168.50.1; KEY=/etc/laubter_sync_key
STATUS=/tmp/laubter-sync; SENT=/tmp/laubter-sync.sent
ip addr show br-lan | grep -q "inet $VIP/" || exit 0
D=$(mktemp -d) || exit 1
trap 'rm -rf "$D"' EXIT
umask 077
report() { echo "$(date +%s) $1" > $STATUS; logger -t laubter-sync "$1"; }
cp /etc/config/dhcp /etc/config/laubter /etc/config/firewall "$D/" || { report "fail: cannot read settings"; exit 1; }
# WireGuard only: the rest of the network config belongs to each router
uci export network | awk '/^config /{p=0} /^config interface .wg0.$/||/^config wireguard_wg0/{p=1} p' > "$D/wg.part"
[ -s "$D/wg.part" ] || { report "fail: no WireGuard config"; exit 1; }
# AdGuard's live config is in RAM; /etc only has the copy from its last stop
cp /tmp/adguardhome/AdGuardHome.yaml "$D/" 2>/dev/null || cp /etc/adguardhome/AdGuardHome.yaml "$D/" || { report "fail: no AdGuard config"; exit 1; }
for f in ddns_token mqtt_secret mesh_secret; do cp /etc/laubter_$f "$D/" 2>/dev/null; done
NOW=$(cd "$D" && sha256sum * | sha256sum | cut -d' ' -f1)
[ "$NOW" = "$(cat $SENT 2>/dev/null)" ] && grep -q ' ok' $STATUS 2>/dev/null && { echo "$(date +%s) ok" > $STATUS; exit 0; }
OUT=$(tar -C "$D" -cf - $(ls "$D") | timeout 60 ssh -T -i $KEY root@$PEER sync 2>&1 | tail -1)
case "$OUT" in
  ok*) echo "$NOW" > $SENT; report "ok" ;;
  *) report "fail: $(echo "${OUT:-no answer}" | sed "s,^fail: ,,")" ;;
esac
