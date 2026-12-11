# Laubter

An opinionated web UI that ties together **OpenWrt**, **ASUS ZenWiFi (AiMesh)** and **Home Assistant** into a single dashboard, with a curated set of self-hosted services (WireGuard, AdGuard Home, optional DuckDNS).

This is not a general-purpose OpenWrt UI. It's built for one stack: an OpenWrt router doing routing/firewall/DHCP/DNS, an ASUS AiMesh system doing WiFi, and Home Assistant running the house.

## Architecture

A single Node.js process on the router (`server/`) serves the SvelteKit frontend (`frontend/`) and a REST + WebSocket API on **port 3001**. It talks to OpenWrt through `ubus`/UCI, to the ASUS mesh over its web API, and to Home Assistant over MQTT.

```
browser ──HTTP/WS :3001──▶ server (Node 22)
                             ├─ ubus / UCI        → OpenWrt
                             ├─ asus-aimesh lib   → ZenWiFi master (HTTPS)
                             ├─ AdGuard Home API  → 127.0.0.1:3080
                             └─ MQTT              → Home Assistant broker
```

Everything is a plugin under `server/src/plugins/` (system, network, dhcp, firewall, wireless, traffic, aimesh, vpn, dns, diagnostics, mqtt).

## Features

- **Dashboard & statistics**: CPU, memory, temperature, WAN throughput and connections, with 24h history
- **Clients**: DHCP leases + mesh clients with per-AP placement
- **Mesh**: AiMesh topology, backhaul, client binding, node management, WiFi settings
- **Firewall / DHCP**: zones, port forwards, rules, static leases
- **VPN**: WireGuard server, peers with QR codes; the public address clients connect to is a fixed IP (`laubter.vpn.endpoint`), with DuckDNS as an option for an ISP without a static IP
- **AdGuard Home**: stats, filters, rewrites, clients, query log
- **Diagnostics**: Ookla speed test, LAN speed test, ping/traceroute
- **Home Assistant**: router sensors via MQTT discovery (see below)

## Home Assistant (MQTT)

Configure under **Settings → Home Assistant**. Entities appear automatically on the **Laubter Router** device and go `unavailable` if the router or server stops.

| Entity | Notes |
|---|---|
| CPU, Memory, Temperature | `state_class: measurement` |
| Download / Upload Speed | WAN Mbps, averaged over the publish interval |
| Active Connections, Connected Clients | conntrack count, DHCP leases |
| VPN Peers | `online/total` |
| DNS Queries / Blocked (24h) | from AdGuard Home |
| WAN, Internet | connectivity binary sensors (interface up / ping 1.1.1.1) |
| Internet Latency | ms to 1.1.1.1 |
| Public IP, WAN IP | public via ipify; WAN is the upstream interface address |
| WAN Downloaded / Uploaded | GB, `total_increasing` (survives reboots) |
| Last Boot | timestamp |

Topics: `<prefix>/sensor/<id>` (default prefix `router`), availability on `<prefix>/status`.

## Cluster (two routers, one gateway address)

The two routers are twins with no primary: **Tzili** (`router-tzili.lan`, 192.168.50.2) and **Gili** (`router-gili.lan`, 192.168.50.3), the same hardware, config and priority. `router.lan` is the gateway (VIP 192.168.50.1), whichever twin holds it. Local names: AdGuard forwards `.lan` to dnsmasq at the VIP (port 5353), and every DHCP reservation has `dns=1`, so names survive a switchover (leases are not shared).

Both routers run Laubter; `http://<VIP>:3001` reaches whichever holds the VIP (keepalived). The **Cluster** page shows both nodes and the gateway's health from either one. Each node polls the other at `/api/cluster/node` with HMAC-signed requests.

- `uci laubter.cluster`: `vip`, `peer`, `self` (this node's own address)
- `/etc/laubter_cluster_secret` (0600, identical on both): signs peer requests and sessions, so a sign-in survives a switchover
- DuckDNS (when on) and MQTT run only on the VIP holder. The live feed (`/ws`) needs a session.
- Settings sync (`scripts/cluster/`, same scripts on both, keys locked to `sync-recv.sh`): every minute the **active** router sends DHCP, AdGuard, firewall, WireGuard and Laubter settings to the standby if they changed. An older AdGuard skips a newer one's settings. Not synced: the rest of the network config and client keys for QR codes.
- The routers are equal (keepalived priority 100 on both, +10 for the gateway holder): the active router keeps the gateway until its internet fails. There is no preferred router and no handback.
- WAN: the ONT (PPPoE, static IP) and both routers' WAN ports share an isolated VLAN on the switch. Only the VIP holder dials (`role.sh`: `ifup`/`ifdown wan`, `network.wan.auto=0` on both). `network.wanlink` (proto `none` on the WAN port, both routers) keeps the port claimed and up, so starting PPPoE on takeover doesn't reset the link (~3.5 s). `wan_check.sh` (keepalived, same on both; in `scripts/cluster/`) pings the next hop when WAN is up, and otherwise checks that the ISP answers PPPoE discovery (needs `pppoe-discovery`). The standby reaches the internet through the active router (`peer-route.sh`, run by `role.sh` and `99-ha-standby`: on the standby only, as both would loop traffic).
- Router-side scripts are installed by hand (not by `deploy.sh`): `sync-send.sh`, `sync-recv.sh` and `peer-route.sh` go in `/etc/laubter.d/`, `wan_check.sh` and `role.sh` in `/etc/keepalived/`, `99-ha-standby` in `/etc/hotplug.d/iface/`. Packages: `pppoe-discovery`, `conntrack`, `flock`.
- Packet steering (**Settings → Network**): `2` (all cores) on both routers. With `1`, the WAN port's traffic (PPPoE included) is pinned to one core, which caps throughput around 1.7 Gbps. The choice is stored in `laubter.perf.packet_steering` (synced), and each router applies it to `network.globals` at startup and on save.
- Switchover: `role.sh` (same on both, serialized with `flock`, acts on whether it holds the VIP rather than on the notify argument, since keepalived can run notify scripts out of order) removes the peer route first on becoming active, before dialing, so packets don't loop between the routers while PPPoE comes up. It flushes connection tracking on every role change (needs `conntrack`), and `99-ha-standby` flushes it again when the active router's WAN comes up, so flows started during the dial get NAT. If PPPoE ever comes up on the standby, `99-ha-standby` hangs it up: the ISP accepts a second session and moves the static IP to it. Measured: ~4 s for a running flow (gateway moves at once, PPPoE up in ~3 s).
- Only the VIP holder serves DHCP. dnsmasq and odhcpd are disabled at boot on both routers (`/etc/init.d/... disable`), so neither answers before keepalived decides; `role.sh` starts and stops them on switchover, and `99-ha-standby` (`/etc/hotplug.d/iface/`) stops it again on the standby if an interface event restarts it.

## Setup & deploy

Node.js must be installed on the router once. See [SETUP.md](SETUP.md).

```sh
./scripts/deploy.sh [router-ip...]   # default both nodes, standby first
```

Development: `cd server && npm run dev`, and `cd frontend && npm run dev` (the dev frontend talks to the router's API).
