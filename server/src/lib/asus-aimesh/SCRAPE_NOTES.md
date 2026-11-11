# ASUS Router UI Scrape — 192.168.50.2

Router: ZenWiFi XD5, AP mode (sw_mode=3), FW 3.0.0.4.388_24095.
All requests are over HTTPS:8443.

## TL;DR — endpoint families

| Family | Verb | URL | Use |
|--------|------|-----|-----|
| Read hooks | GET | `/appGet.cgi?hook=<func>(...);<func2>(...)` | All read paths (must URL-encode `;` → `%3B`) |
| Lightweight write | POST | `/applyapp.cgi` | Modern ajax writes (`action_mode=apply`, `config_changed`, `force_roaming`, `firmware_check`, `device_reboot`, `reset_default`, `onboarding`, `re_reconnect`, `prefer_node_apply`) |
| Form write (legacy) | POST | `/start_apply.htm`, `/start_apply2.htm` | Server-rendered settings forms (`action_mode=apply` or `apply_new`, often with `action_script=restart_*`) |
| Form write (legacy alt) | POST | `/apply.cgi` | Reboot, log clear, WoL, network tools |
| Status poll | GET | `/ajax_status.xml?hash=<rand>` | Per-tick "is router up" |
| Mesh onboarding poll | GET | `/ajax_onboarding.asp?_=<ts>` | Mesh onboarding state |
| Diagnostic CGI | GET | `/get_port_status.cgi?node_mac=all` | Per-port link state |
| Diagnostic CGI | GET | `/get_diag_wifi_traffic.cgi?node_mac=&band_mac=` | Per-band tx/rx stats |
| Diagnostic CGI | GET | `/get_diag_eth_traffic.cgi?node_mac=&is_bh=0\|1` | Eth backhaul/fronthaul stats |
| Direct file | GET | `/syslog.txt` | Plain syslog |
| Client icon | GET | `/appGet.cgi?hook=get_upload_icon()&clientmac=<MAC>` | Per-client custom icon |

## Critical gotchas

1. **`;` MUST be URL-encoded as `%3B` between hooks** — otherwise only the first hook is parsed and the rest silently dropped. `appGet.cgi` returns 200 OK either way; bug shows up only as missing keys.
2. **HTTPS-only on port 8443**, self-signed cert. Plain HTTP redirects there.
3. **Unset nvram keys are silently omitted** from the response object (no error, no empty string).
4. **In AP mode (sw_mode=3) many pages have far fewer fields** than router mode — no DHCP server config, no IPTV, no Routes, no Connections page, no IPv6 status.
5. **`action_mode` strings sometimes have leading/trailing spaces** (e.g. `" Clear "` for log clear, `" Refresh "` for diagnostic). Don't trim them.
6. **`apply_new` vs `apply`**: form-based pages use `apply_new` to re-render on the response side; ajax paths use `apply`.
7. **Live data refresh on most pages re-fetches the same 4-tuple**: `get_cfg_clientlist + get_clientlist + get_clientlist_from_json_database + nvram_char_to_ascii(sta_binding_list,sta_binding_list)` every 3-5s.

## Core endpoint patterns

- `GET /appGet.cgi?hook=<func>(<args>)` — single hook
- `GET /appGet.cgi?hook=<func1>()%3B<func2>()...` — multiple hooks separated by `;` (URL-encoded `%3B`)
- `GET /ajax_status.xml?hash=<random>` — status polling
- `GET /ajax_onboarding.asp` — AiMesh onboarding/status

## Hooks observed

| Hook | Purpose | Page |
|------|---------|------|
| `get_clientlist()` | Connected clients | Network Map |
| `get_cfg_clientlist()` | Mesh nodes (cfg = config_sync) | Network Map |
| `nvram_get(<key>)` | Read single nvram var | Everywhere |
| `nvram_char_to_ascii(<key>,<key>)` | Read nvram value as ASCII (for SSID/PSK with special chars) | Network Map |

## Core endpoint patterns

- `GET /appGet.cgi?hook=<func>(<args>)` — single hook
- `GET /appGet.cgi?hook=<func1>()%3B<func2>()...` — multiple hooks separated by `;` (URL-encoded `%3B`)
- `GET /ajax_status.xml?hash=<random>` — status polling
- `GET /ajax_onboarding.asp` — AiMesh onboarding/status

## Hooks observed

| Hook | Purpose | Page |
|------|---------|------|
| `get_clientlist()` | Connected clients | Network Map |
| `get_cfg_clientlist()` | Mesh nodes (cfg = config_sync) | Network Map |
| `nvram_get(<key>)` | Read single nvram var | Everywhere |
| `nvram_char_to_ascii(<key>,<key>)` | Read nvram value as ASCII (for SSID/PSK with special chars) | Network Map |

### Client/topology hooks (Network Map → Clients view)

| Hook | Returns | Notes |
|------|---------|-------|
| `get_clientlist()` | Full client list keyed by MAC | Live data; ~95KB for 40 clients. Fields per client: `type, defaultType, name, nickName, ip, mac, from, macRepeat, isGateway, isWebServer, isPrinter, isITunes, dpiType, dpiDevice, vendor, isWL (0=wired, 1=2G, 2=5G, 3=5G-1, 4=6G), isGN, isOnline, ssid, isLogin, opMode, rssi, curTx, curRx, totalTx, totalRx, wlConnectTime, ipMethod, ROG, group, callback, keeparp, qosLevel...` |
| `get_cfg_clientlist()` | Mesh node array | Each node: `alias, model_name, ui_model_name, product_id, fwver, ip, mac, online, ap2g, ap5g, ap5g1, apdwb, ap6g, wired_mac[], pap2g, rssi2g, pap5g, rssi5g, level, re_path, config{}, sta2g/5g/6g, capability{}` |
| `get_wclientlist()` | `{parent_mac: {2G/5G/5G1: [client_macs]}}` | Wireless tree only |
| `get_wiredclientlist()` | `{parent_mac: [client_macs]}` | Ethernet-attached clients (excluding mesh nodes themselves) |
| `get_allclientlist()` | `{parent_mac: {band: {client_mac: {ip, rssi}}}}` | Combined wireless tree with rssi |
| `get_clientlist_from_json_database()` | Historical cached client metadata | Persists `vendor, vendorclass, type, os_type, sdn_idx, amesh_isRe, amesh_bind_mac, amesh_bind_band` |
| `get_upload_icon()&clientmac=<MAC>` | Custom icon (base64?) per client | Called per-client |
| `wl_control_channel()` | Current ch per band, e.g. `["1","100"]` | |
| `wl_nband_info()` | Band capability info | |
| `channel_list_2g()` / `channel_list_5g()` | Available channels | |

### Write endpoint
- `POST /applyapp.cgi?action_mode=update_client_list` — used to save client name/type edits

### Auth
- Login redirects to `https://<host>:8443/index.asp` (HTTPS port 8443 forced)
- Self-signed cert (ERR_CERT_AUTHORITY_INVALID — must allow)
- Session via cookie (set on login at `/Main_Login.asp`)

### nvram keys observed
- `MULTIFILTER_BLOCK_ALL`
- `ASUS_EULA`, `ASUS_EULA_time`
- `ddns_enable_x`, `ddns_server_x`
- `TM_EULA`, `TM_EULA_time`
- `productid`, `territory_code`
- `wlc_band`
- `sw_mode`, `wps_enable`, `smart_connect_x`, `smart_connect_selif_x`
- `wl0_*` / `wl1_*`: `nmode_x`, `auth_mode_x`, `crypto`, `mfp`, `wep_x`, `key`, `key1..4`, `mbo_enable`, `ssid`, `wpa_psk`

## AiMesh page (AiMesh.asp)

### Read endpoints (per-tick polling on this page)
Every ~3-5s, the page re-fetches:
- `appGet.cgi?hook=get_cfg_clientlist()` — node list (master + nodes)
- `appGet.cgi?hook=get_clientlist()` — live clients
- `appGet.cgi?hook=get_clientlist_from_json_database()` — historical client metadata
- `appGet.cgi?hook=nvram_char_to_ascii(sta_binding_list,sta_binding_list)` — client→AP bindings

### Per-node Network tab (selected node)
Three additional CGIs (NOT appGet.cgi):
- `GET /get_diag_wifi_traffic.cgi?node_mac=<mac>&band_mac=<bssid>` → `{data:{tx,rx,avg_tx,avg_rx},error_status}`
- `GET /get_diag_eth_traffic.cgi?node_mac=<mac>&is_bh=<0|1>` → `{data:{tx,rx,avg_tx,avg_rx},phy:{tx,rx},error_status}`
- `GET /get_port_status.cgi?node_mac=all` → `{node_info:{mac:{cd_good_to_go}},port_info:{mac:{W0|L1|L2|L3|U1:{is_on,cap,max_rate,link_rate,...}}}}`
  - Port naming: `W0`=WAN, `L1..L3`=LAN, `U1`=USB
  - `cap` is a bitmask: 1=WAN, 2=LAN, 128=USB, 1073741825=2.5G WAN, etc.

### Write endpoint — `POST /applyapp.cgi`
Body is form-urlencoded `nvram_set`-style. All writes go through `httpApi.nvramSet(obj)`.

| Operation | Body keys |
|-----------|-----------|
| Reboot whole mesh | `action_mode=device_reboot` |
| Reset to defaults | `action_mode=reset_default` |
| Force-roam client | `action_mode=force_roaming` (+ params) |
| Apply nvram changes | `action_mode=apply` |
| Restart wireless | `action_mode=apply&rc_service=restart_wireless` |
| Toggle LED on master | `led_val=0\|1&action_mode=apply&rc_service=ctrl_led` |
| Set master alias | `cfg_alias=<name>&action_mode=apply` |
| Set per-node config (alias/LED/prefer_ap/radio) | `re_mac=<mac>&config=<JSON>&action_mode=config_changed` |
| Set client→AP bind | `sta_binding_list=<encoded>&action_mode=apply&rc_service=update_sta_binding` |
| Trigger FW check | `action_mode=firmware_check` |
| Trigger onboarding | `action_mode=onboarding` |
| Reconnect to mesh | `action_mode=re_reconnect` |
| Apply preferred AP | `action_mode=prefer_node_apply` |
| Set ethernet backhaul mode | `amas_eap_bhmode=<mask>&action_mode=apply&rc_service=restart_wireless` |

### Per-node `config` JSON shape (write via `action_mode=config_changed`)
Observed sub-objects:
- `misc.cfg_alias` — node display name
- `central_led.bc_ledLv` — LED level (0-3)
- `prefer_ap.amas_wlc_target_bssid` — preferred backhaul BSSID

### Polling & idempotency notes
- Master sends `applyapp.cgi action_mode=firmware_check` periodically — that's the page's auto-FW check.
- The `ajax_status.xml?hash=<rand>` calls return router up/state; `ajax_onboarding.asp` returns mesh onboarding state. Both are very lightweight.

## Pages → URLs

| Menu | URL |
|------|-----|
| Network Map | `/index.asp` |
| AiMesh | `/AiMesh.asp` |
| Guest Network | `/Guest_network.asp` |
| Wireless | `/Advanced_Wireless_Content.asp` |
| LAN | `/Advanced_LAN_Content.asp` |
| Administration | `/Advanced_OperationMode_Content.asp` |
| System Log | `/Main_LogStatus_Content.asp` |
| Network Tools | `/Main_Analysis_Content.asp` |
| Internet device-map | `/device-map/internet.asp` |
| Router device-map | `/device-map/router.asp` |
| Clients device-map | `/device-map/clients.asp` |
| AiMesh device-map | `/device-map/amesh.asp` |
| Wireless Log | `/Main_WStatus_Content.asp` (textarea-rendered) |
| Network Analysis (ping/traceroute/nslookup) | `/Main_Analysis_Content.asp` |
| Netstat | `/Main_Netstat_Content.asp` |
| Wake on LAN | `/Main_WOL_Content.asp` |
| Smart Connect Rule | `/Advanced_Smart_Connect.asp` |
| Operation Mode | `/Advanced_OperationMode_Content.asp` |
| System | `/Advanced_System_Content.asp` |
| Firmware Upgrade | `/Advanced_FirmwareUpgrade_Content.asp` |
| Restore/Save/Upload Setting | `/Advanced_SettingBackup_Content.asp` |
| Switch Control (under LAN) | `/Advanced_SwitchCtrl_Content.asp` |
| Privacy | `/Advanced_Privacy.asp` |

## Operation Mode (sw_mode) values

| Value | Meaning |
|-------|---------|
| `1` | Wireless Router |
| `2` | Repeater (sub-modes via `wlc_psta`, `wlc_express`) |
| `3` | Access Point (current) |
| `4` | Media Bridge |
| `5` | AiMesh Node |

Form: POST `/start_apply.htm` with `sw_mode=<n>`, `action_mode=apply`.

## Network Tools

### Ping/Traceroute/Nslookup (Main_Analysis_Content.asp)
Form fields: `cmdMethod=ping|traceroute|nslookup`, `destIP`, `pingCNT`, `wans_ntool_unit`. Hidden `SystemCmd` is built from these. Submit triggers `onSubmitCtrl(this, ' Refresh ')` — note the spaces in `action_mode`.

### Wake on LAN (Main_WOL_Content.asp)
POST `/apply.cgi` with `wollist_macAddr=<MAC>` (or pre-built `wollist=`).

## Guest Network (Guest_network.asp)

NVRAM keys per band/index (X = 1, 2, 3 for the 3 guest networks per band):
- `wl<band>.<X>_bss_enabled` — `0|1`
- `wl<band>.<X>_ssid`
- `wl<band>.<X>_auth_mode_x` — `open|psk2|psk2sae|sae|...`
- `wl<band>.<X>_wpa_psk`
- `wl<band>.<X>_lanaccess` — `on|off` (allow access to LAN)
- `wl<band>.<X>_expire` — seconds (0 = unlimited)
- `wl<band>.<X>_macmode` — `disabled|allow|deny`

`sdn_idx`/`sdn_rl` are empty on this firmware — no SDN profile system.

## Firmware/Restore endpoints (not yet probed)

- Firmware upgrade: file upload to `/upgrade.cgi` (typical Asus path) — needs to be tested
- Settings export: GET `Settings_<MAC>.CFG` from `/Advanced_SettingBackup_Content.asp` form
- Settings import: POST file to `/upload.cgi`
