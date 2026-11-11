# Laubter

An opinionated web UI that ties together **OpenWrt**, **ASUS ZenWiFi (AiMesh)** and **Home Assistant** into a single dashboard, with a curated set of self-hosted services (WireGuard, AdGuard Home, DuckDNS).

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
- **VPN**: WireGuard server, peers with QR codes, DuckDNS (updated automatically)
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

## Setup & deploy

Node.js must be installed on the router once. See [SETUP.md](SETUP.md).

```sh
./scripts/deploy.sh [router-ip]   # default 192.168.50.1; builds, uploads, installs procd service
```

Development: `cd server && npm run dev`, and `cd frontend && npm run dev` (the dev frontend talks to the router's API).
