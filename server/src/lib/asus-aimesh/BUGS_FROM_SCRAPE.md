# asus-aimesh client bugs identified from UI scrape

Each bug is keyed to `client.ts:LINE` and the matching evidence from the scraped UI/`httpApi.js`. Sorted by severity.

---

## CRITICAL

### Bug 1 — All writes go to wrong endpoint (`start_apply.htm` vs `applyapp.cgi`)

**Location**: `client.ts:319` (the `apply()` method); affects every method that calls `apply()` — `bindClient`, `setNodeConfig`, `setLed`, `setBackhaulPriority`, `rebootNode`, `setWifiConfig`, `setGuestConfig`, `setRadioConfig`, `addNode`.

**Evidence**: `_httpApi.js` line 191-203, the canonical `nvramSet`:
```js
"nvramSet": function(postData, handler){
  $.ajax({
    url: '/applyapp.cgi',
    dataType: 'json',
    data: postData,
    type: 'POST',
    ...
  })
}
```
Every AiMesh-page write the UI does (LED, alias, sta_binding, config_changed, force_roaming, firmware_check, etc.) goes through `applyapp.cgi` — confirmed in network capture:
- `POST /applyapp.cgi` body `action_mode=firmware_check`
- `POST /applyapp.cgi?action_mode=update_client_list`

**Why it matters**: `start_apply.htm` is the legacy form-submission endpoint that returns rendered HTML and triggers `action_wait` redirects. `applyapp.cgi` returns JSON and is the lightweight path. Posting AJAX-style `config_changed` to `start_apply.htm` may not parse the same way and definitely won't return the JSON the UI expects.

**Fix**: Add a separate `applyApp(params)` method that POSTs to `/applyapp.cgi` and route all the small AiMesh writes through it. Keep `start_apply.htm` only for legacy multi-field form submissions if any (none of the current methods need it).

---

### Bug 2 — `setNodeConfig` uses wrong action_mode + wrong parameter shape

**Location**: `client.ts:277-283`
```ts
async setNodeConfig(nodeMac: string, config: Record<string, Record<string, string>>): Promise<void> {
  await this.apply({
    action_mode: 'apply',                                                           // WRONG
    rc_service: 'restart_cfgsync',                                                  // WRONG
    amesh_le_client_list: `${nodeMac.toUpperCase()}>${JSON.stringify(config)}`     // WRONG
  });
}
```

**Evidence**: `02-aimesh-inline.js:3061-3070`
```js
function manage_set_config(_data, _nodeMac) {
  httpApi.nvramSet({
    "config" : JSON.stringify(_data),
    "re_mac" : _nodeMac,
    "action_mode": "config_changed"
  }, ...);
}
```

**Fix**:
```ts
await this.applyApp({
  action_mode: 'config_changed',
  re_mac: nodeMac.toUpperCase(),
  config: JSON.stringify(config)
});
```

This bug means **every per-node config change is silently failing or hitting a different code path** — LED, backhaul priority, preferred uplink, alias rename. They all funnel through `setNodeConfig`.

---

### Bug 3 — `setLed` uses wrong nested key (`ctrl_led.led_val` vs `central_led.bc_ledLv`)

**Location**: `client.ts:287`, `types.ts:71` (`AsusNodeConfig.ctrl_led`)
```ts
async setLed(nodeMac: string, enabled: boolean): Promise<void> {
  await this.setNodeConfig(nodeMac, { ctrl_led: { led_val: enabled ? '1' : '0' } });
}
```

**Evidence**: `02-aimesh-inline.js:2701-2710`
```js
function manage_get_led_control(_node_info, _node_capability){
  if(_node_capability.central_led) {
    result.support = "central_led";
    if("config" in _node_info && "central_led" in _node_info.config) {
      if("bc_ledLv" in _node_info.config.central_led)
        result.value = parseInt(_node_info.config.central_led.bc_ledLv);
    }
  }
}
```
And master-LED toggle is different again (`_httpApi.js`-style nvramSet of `led_val` directly):
```js
httpApi.nvramSet({"led_val": switch_status, "rc_service": "ctrl_led", "action_mode": "apply"});
```

**Fix**: Two paths:
1. **Master node LED** (where this client is logged in): set `led_val=0|1`, `rc_service=ctrl_led`, `action_mode=apply` directly via `applyApp`.
2. **Mesh node LED**: send `config` JSON of `{central_led: {bc_ledLv: 0 or 3}}` via `setNodeConfig` (after Bug 2 is fixed). Note it's a **level (0–3)**, not a boolean.

Update `AsusNodeConfig` type to match: rename `ctrl_led?: { led_val?: string }` → `central_led?: { bc_ledLv?: string }`.

---

### Bug 4 — `apply()` invalidates token on every write — guarantees subsequent failure

**Location**: `client.ts:328-331`
```ts
this.cooldownUntil = Date.now() + COOLDOWN_DURATION;  // 15s
this.token = '';                                       // ← clears token
this.cache.clear();
```
Combined with `client.ts:88` `LOGIN_RATE_LIMIT = 30_000`:
```ts
if (now - this.lastLoginAttempt < LOGIN_RATE_LIMIT) return false;
```

**Why it's broken**: Apply → cooldown 15s → next call within 15-30s window hits `ensureAuth` → token is empty so it tries to `login()` → blocked by 30s rate limit → returns `false` → `Not authenticated` error. There's a 15-second hole where every call deterministically fails.

**Evidence**: ASUS doesn't actually invalidate tokens on apply. The browser session in this scrape kept working through dozens of `applyapp.cgi` POSTs without re-login. Only `restart_httpd`/`reboot` flap the daemon, and even then the token comes back valid.

**Fix**: Don't clear the token in `apply()`. Only clear it when a response actually proves the session is gone (the existing `Main_Login` redirect check at line 333-336 already handles that case).

---

## HIGH

### Bug 5 — Cookie name `asus_s_token` is likely wrong

**Location**: `client.ts:155, 316, 358`

The login response is parsed at line 100 as `"asus_token":"..."`, but then we send `Cookie: asus_s_token=...`. The mismatched names are suspicious — most ASUS firmwares use `asus_token` as the cookie name (matching the JSON key from login).

I couldn't confirm conclusively from the browser session because the cookie is HTTP-only. Recommend testing both names with a quick smoke test:
```bash
curl -sk -H 'Cookie: asus_token=<TOKEN>' 'https://192.168.50.2:8443/appGet.cgi?hook=nvram_get(productid)'
curl -sk -H 'Cookie: asus_s_token=<TOKEN>' 'https://192.168.50.2:8443/appGet.cgi?hook=nvram_get(productid)'
```
Whichever returns `{"productid":"XD4PRO"}` (vs HTML login page) is correct.

If `asus_s_token` fails on this firmware (3.0.0.4.388_24095) but works on others, the lib needs to handle both. Cleanest fix: capture the actual `Set-Cookie` header from the login response (use `curl -i`), parse the cookie name from there, and reuse it on subsequent requests.

---

### Bug 6 — `rebootNode` uses `action_mode=reboot` (whole-device) instead of node-targeted

**Location**: `client.ts:297-302`
```ts
await this.apply({
  action_mode: 'reboot',
  re_mac: nodeMac.toUpperCase()
});
```

**Evidence**: From scrape, `action_mode=reboot` is used by the master `rebootForm` (form 7 on most pages, posts to `apply.cgi`) which reboots the master itself. For node-targeted reboot, the AiMesh page uses `action_mode=device_reboot` (line 2517 + 4776 of inline JS) — but this also reboots the device the request was sent to. To reboot a *specific mesh node*, you typically use `config_changed` with a `reboot` config key, or `applyapp.cgi` with `action_mode=device_reboot&re_mac=<mac>`.

**Action**: Test what `action_mode=reboot&re_mac=...` actually does on this firmware — does it reboot the master and ignore `re_mac`, or honor `re_mac`? My read is the former, which means `rebootNode` reboots the master regardless of which node was passed. **Don't ship this without confirming.**

---

### Bug 7 — `setBackhaulPriority` writes a probably-nonexistent config path

**Location**: `client.ts:291-294`
```ts
async setBackhaulPriority(nodeMac: string, mode: 'auto' | 'ethernet' | 'wireless'): Promise<void> {
  const val = mode === 'ethernet' ? '1' : mode === 'wireless' ? '2' : '3';
  await this.setNodeConfig(nodeMac, { backhalctrl: { amas_ethernet: val } });
}
```

**Evidence**: I couldn't find any reference to `backhalctrl.amas_ethernet` in the inline scripts. The actual mechanism the UI uses for "Backhaul Connection Priority" is the global `amas_eap_bhmode` nvram (line 4677 of `02-aimesh-inline.js`):
```js
var nvramSet_obj = {"amas_eap_bhmode": "3100", "action_mode" : "apply", "rc_service" : "restart_wireless"};
```

`amas_eap_bhmode` is a 4-character bitmask string (one digit per band: WAN, 2G, 5G, 5G2/6G). `3100` means: WAN=3 (auto), 2G=1 (eth-only), 5G=0, 5G2=0. The Management tab UI shows two options ("Auto (Ethernet-based)" and "1G WAN only") which translate to different mask values.

This is a **per-master** setting, not per-node. Per-node "Preferred WiFi Uplink AP" is the only per-node uplink control, and it's via `config.prefer_ap.amas_wlc_target_bssid`.

**Fix**: Replace with a `setBackhaulMode(mode)` (no nodeMac argument) that writes `amas_eap_bhmode` globally; add a separate `setPreferredUplink(nodeMac, targetBssid)` that goes through `config_changed` with `prefer_ap.amas_wlc_target_bssid`.

---

### Bug 8 — Login parser only handles JSON-body responses

**Location**: `client.ts:94-107`
```ts
const { stdout } = await exec('curl', [
  '-sk', '-X', 'POST', `${this.baseUrl}/login.cgi`,
  '-H', `user-agent: ${USER_AGENT}`,
  '-d', `login_authorization=${auth}`
], { timeout: this.timeout });

const match = stdout.match(/"asus_token":"([^"]+)"/);
```

Some ASUS firmwares set the token via `Set-Cookie` header on the login response and return an empty/redirect body. Without `-i`, the body has nothing to match and login appears to fail even though it succeeded.

**Fix**: Use `curl -i` and parse both:
1. `Set-Cookie: <name>=<token>` header (preferred, gives you the cookie name too)
2. Body match `"asus_token":"..."` as fallback

---

## MEDIUM

### Bug 9 — `searchNodes` JSON parser is fragile

**Location**: `client.ts:723-745`. The page returns ASP-rendered JS variable assignments like `var get_onboardinglist = "..."`, not raw JSON. The current regex strips everything before the first `{` or `[`, which can grab the wrong variable on a multi-var page.

**Fix**: Hit `appGet.cgi?hook=get_onboardinglist()` directly if available; otherwise extract by variable name with a targeted regex.

### Bug 10 — `getInfo()` fetches `wl2_ssid` which doesn't exist on dual-band routers

**Location**: `client.ts:197`. Not a bug per se (ASUS silently drops unset keys, see SCRAPE_NOTES.md gotcha #3) — but it pollutes the response and is wasteful.

**Fix**: Probe `band_num` first (or just trim the response client-side; harmless either way).

### Bug 11 — `addNode` uses unverified `rc_service=ob_selection`

**Location**: `client.ts:747-754`. I haven't seen `ob_selection` in the inline JS. Onboarding flow uses `action_mode=onboarding` (line 3974). Worth verifying against the actual onboarding page.

---

## Summary of impact

If a single user-visible "lib is buggy" symptom is "writes seem to succeed but nothing changes", the chain is:
- **Bug 1** routes the write to the wrong endpoint
- **Bug 2** sends the wrong shape so even the right endpoint wouldn't recognize it
- **Bug 4** then poisons the next read

That's three independent failure modes stacked on every node config write. Fixing 1 + 2 + 4 together (plus verifying 5) should resolve the bulk of the flakiness.
