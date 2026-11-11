/**
 * asus-aimesh — ASUS AiMesh Router Client
 *
 * A standalone TypeScript library for communicating with ASUS routers
 * running AiMesh firmware. Uses the undocumented ASUS app API.
 *
 * Features:
 * - Authentication with automatic token refresh and rate limiting
 * - Mesh topology: nodes, clients, per-band client mapping
 * - Client binding (sta_binding_list)
 * - Node configuration (LED, backhaul priority, preferred uplink)
 * - Cooldown management to prevent ASUS lockouts
 *
 * @example
 * ```ts
 * const asus = new AsusAiMeshClient({
 *   host: '192.168.50.2',
 *   port: 8443,
 *   proto: 'https',
 *   username: 'admin',
 *   password: 'mypassword'
 * });
 *
 * const nodes = await asus.getNodes();
 * const topology = await asus.getTopology();
 * await asus.bindClient('AA:BB:CC:DD:EE:FF', '11:22:33:44:55:66');
 * ```
 */

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type {
  AsusConnectionConfig, AsusNodeRaw, AsusClientRaw,
  AsusTopologyData, AsusTopoClientEntry,
  NodeTemperature, NodeSystemStats, PortInfo, PortSpeed, NodeStats,
  WifiBandConfig, GuestNetworkConfig, RadioBandConfig, OnboardingNode,
  SystemConfig, FirmwareStatus, WirelessAdvancedConfig, MacFilterConfig, MacFilterMode,
  SmartConnectConfig, SwitchControlConfig
} from './types.js';

const exec = promisify(execFile);

const USER_AGENT = 'asusrouter-Android-DUTUtil-1.0.0.245';
const TOKEN_LIFETIME = 20 * 60 * 1000; // 20 minutes
const COOLDOWN_DURATION = 15_000; // 15 seconds after apply
const LOGIN_RATE_LIMIT = 30_000; // min 30s between login attempts
const CACHE_TTL = 5_000; // 5 seconds

export interface AsusClientOptions extends AsusConnectionConfig {
  /** Custom fetch timeout in ms (default: 10000) */
  timeout?: number;
}

export class AsusAiMeshClient {
  private config: AsusConnectionConfig;
  private timeout: number;

  // Auth state
  // sessionCookie holds the full "name=value" pair captured from Set-Cookie
  // on login, so we don't have to guess between asus_token vs asus_s_token.
  private sessionCookie = '';
  private tokenTime = 0;
  private lastLoginAttempt = 0;
  private cooldownUntil = 0;

  // Response cache
  private cache = new Map<string, { data: string; ts: number }>();

  constructor(opts: AsusClientOptions) {
    this.config = {
      host: opts.host,
      port: opts.port,
      proto: opts.proto,
      username: opts.username,
      password: opts.password,
    };
    this.timeout = opts.timeout ?? 10_000;
  }

  get baseUrl(): string {
    return `${this.config.proto}://${this.config.host}:${this.config.port}`;
  }

  // ============================================================
  // Authentication
  // ============================================================

  /** Force a fresh login. Returns true on success. */
  async login(): Promise<boolean> {
    const now = Date.now();
    if (now < this.cooldownUntil) return false;
    if (now - this.lastLoginAttempt < LOGIN_RATE_LIMIT) return false;

    this.lastLoginAttempt = now;
    const auth = Buffer.from(`${this.config.username}:${this.config.password}`).toString('base64');

    try {
      // -i: include response headers so we can parse Set-Cookie. ASUS firmwares vary
      // in cookie name (asus_token vs asus_s_token), so capture name=value verbatim.
      const { stdout } = await exec('curl', [
        '-sik', '-X', 'POST', `${this.baseUrl}/login.cgi`,
        '-H', `user-agent: ${USER_AGENT}`,
        '-d', `login_authorization=${auth}`
      ], { timeout: this.timeout });

      const cookie = parseSetCookie(stdout, /^asus_s?_?token$/i);
      if (cookie) {
        this.sessionCookie = cookie;
        this.tokenTime = now;
        return true;
      }
      // Fallback for firmwares that return the token only in the JSON body.
      const bodyMatch = stdout.match(/"asus_token":"([^"]+)"/);
      if (bodyMatch) {
        this.sessionCookie = `asus_token=${bodyMatch[1]}`;
        this.tokenTime = now;
        return true;
      }
    } catch { /* login failed */ }

    return false;
  }

  /** Ensure we have a valid session. Returns true if authenticated. */
  async ensureAuth(): Promise<boolean> {
    const now = Date.now();
    if (now < this.cooldownUntil) return false;
    if (this.sessionCookie && (now - this.tokenTime) < TOKEN_LIFETIME) return true;
    return this.login();
  }

  /** Test connection and credentials. */
  async testConnection(): Promise<{ ok: boolean; error?: string; data?: Record<string, string> }> {
    this.sessionCookie = '';
    this.tokenTime = 0;

    if (await this.login()) {
      try {
        const data = await this.fetch<Record<string, string>>('nvram_get(productid)');
        if (data.productid) return { ok: true, data };
        return { ok: false, error: 'Logged in but could not read data. The router may have rate-limited login attempts.' };
      } catch {
        return { ok: false, error: 'Login succeeded but data fetch failed.' };
      }
    }

    return { ok: false, error: 'Authentication failed. Check credentials or wait 1-2 minutes (ASUS rate limits).' };
  }

  // ============================================================
  // Data fetching (with cache)
  // ============================================================

  /** Fetch data from the ASUS app API via appGet.cgi hook. */
  async fetch<T = unknown>(hook: string): Promise<T> {
    const now = Date.now();
    const cached = this.cache.get(hook);
    if (cached && (now - cached.ts) < CACHE_TTL) {
      return JSON.parse(cached.data) as T;
    }

    if (!await this.ensureAuth()) {
      throw new AsusError('Not authenticated', 'AUTH_FAILED');
    }

    const { stdout } = await exec('curl', [
      '-sk',
      '-H', `Cookie: ${this.sessionCookie}`,
      '-H', `user-agent: ${USER_AGENT}`,
      `${this.baseUrl}/appGet.cgi?hook=${hook}`
    ], { timeout: this.timeout });

    if (looksLikeLoginRedirect(stdout)) {
      // Session expired, try re-login once
      this.sessionCookie = '';
      if (await this.login()) return this.fetch<T>(hook);
      throw new AsusError('Session expired', 'SESSION_EXPIRED');
    }

    this.cache.set(hook, { data: stdout, ts: now });
    return JSON.parse(stdout) as T;
  }

  // ============================================================
  // High-level API
  // ============================================================

  /** Get all mesh nodes. */
  async getNodes(): Promise<AsusNodeRaw[]> {
    const data = await this.fetch<{ get_cfg_clientlist: AsusNodeRaw[] }>('get_cfg_clientlist()');
    return data.get_cfg_clientlist ?? [];
  }

  /** Get all clients. */
  async getClients(): Promise<Record<string, AsusClientRaw>> {
    const data = await this.fetch<{ get_clientlist: Record<string, AsusClientRaw> }>('get_clientlist()');
    return data.get_clientlist ?? {};
  }

  /** Get per-node-per-band topology. */
  async getTopologyData(): Promise<AsusTopologyData> {
    const data = await this.fetch<{ get_allclientlist: AsusTopologyData }>('get_allclientlist()');
    return data.get_allclientlist ?? {};
  }

  /** Get router info (SSID, product ID, firmware, LAN IP). */
  async getInfo(): Promise<Record<string, string>> {
    return this.fetch<Record<string, string>>(
      'nvram_get(wl0_ssid)%3Bnvram_get(wl1_ssid)%3Bnvram_get(wl2_ssid)%3Bnvram_get(productid)%3Bnvram_get(firmver)%3Bnvram_get(buildno)%3Bnvram_get(lan_ipaddr)'
    );
  }

  /** Get all data needed for full topology rendering. */
  async getFullTopology(): Promise<{
    nodes: AsusNodeRaw[];
    clients: Record<string, AsusClientRaw>;
    topology: AsusTopologyData;
    info: Record<string, string>;
  }> {
    const [nodesResp, clientsResp, topoResp, info] = await Promise.all([
      this.fetch<{ get_cfg_clientlist: AsusNodeRaw[] }>('get_cfg_clientlist()'),
      this.fetch<{ get_clientlist: Record<string, AsusClientRaw> }>('get_clientlist()'),
      this.fetch<{ get_allclientlist: AsusTopologyData }>('get_allclientlist()'),
      this.getInfo()
    ]);

    return {
      nodes: nodesResp.get_cfg_clientlist ?? [],
      clients: clientsResp.get_clientlist ?? {},
      topology: topoResp.get_allclientlist ?? {},
      info
    };
  }

  // ============================================================
  // Client binding
  // ============================================================

  /** Get the raw sta_binding_list string from NVRAM (decoded). */
  async getBindingList(): Promise<string> {
    const data = await this.fetch<{ sta_binding_list: string }>('nvram_get(sta_binding_list)');
    return (data.sta_binding_list ?? '')
      .replace(/&#60/g, '<').replace(/&#62/g, '>').replace(/&#124/g, '|').replace(/&#44/g, ',');
  }

  /**
   * Parse the raw sta_binding_list into structured entries.
   * Wire format (concatenated, leading '<' on each entry):
   *
   *   <NODEMAC>online>CLIENT_MAC,band|CLIENT_MAC,band|...
   *
   * `online` is a flag (1 = node was online when bound). `band` is `0`=auto,
   * `1`=2.4G, `2`=5G, `3`=5G-1, `4`=6G.
   *
   * If a node MAC referenced here is NOT in the current cfg_clientlist (e.g.
   * a node was removed but the binding lingered), clients on it can fail to
   * roam — that's the most common cause of "client stuck disconnected after
   * a bind".
   */
  async getBindings(): Promise<Array<{
    nodeMac: string;
    nodeOnline: boolean;
    clients: Array<{ clientMac: string; band: string }>;
  }>> {
    const raw = await this.getBindingList();
    const entries = raw.split('<').filter(Boolean);
    return entries.map(entry => {
      const parts = entry.split('>');
      const nodeMac = (parts[0] ?? '').toUpperCase();
      const nodeOnline = parts[1] === '1';
      const clients = (parts[2] ?? '').split('|').filter(Boolean).map(c => {
        const [clientMac, band] = c.split(',');
        return { clientMac: (clientMac ?? '').toUpperCase(), band: band ?? '0' };
      });
      return { nodeMac, nodeOnline, clients };
    });
  }

  /**
   * Wipe every entry from sta_binding_list — useful when bindings have left
   * clients stranded (target node went offline / changed MAC, etc.). Equivalent
   * to unbinding every client at once.
   */
  async clearAllBindings(): Promise<void> {
    await this.applyApp({
      action_mode: 'apply',
      rc_service: 'update_sta_binding',
      sta_binding_list: '',
    });
  }

  /**
   * Bind a client to a specific mesh node.
   * @param clientMac - Client MAC address
   * @param targetMac - Target node MAC (empty string to unbind)
   * @param band - Band index (default '0' = auto)
   */
  async bindClient(clientMac: string, targetMac: string, band = '0'): Promise<void> {
    const current = await this.getBindingList();
    const clientUp = clientMac.toUpperCase();
    const targetUp = targetMac.toUpperCase();

    // Parse and remove client from existing bindings
    const entries = current.split('<').filter(Boolean);
    const cleaned = entries.map(entry => {
      const parts = entry.split('>');
      const nodeClients = (parts[2] ?? '').split('|')
        .filter(c => c && !c.toUpperCase().startsWith(clientUp));
      return nodeClients.length > 0 ? `${parts[0]}>${parts[1]}>${nodeClients.join('|')}` : '';
    }).filter(Boolean);

    // Build new list
    let newList = cleaned.length > 0 ? '<' + cleaned.join('<') : '';
    if (targetUp) {
      newList += `<${targetUp}>1>${clientUp},${band}`;
    }

    await this.applyApp({
      action_mode: 'apply',
      rc_service: 'update_sta_binding',
      sta_binding_list: newList,
    });
  }

  /** Unbind a client (auto-roaming). */
  async unbindClient(clientMac: string): Promise<void> {
    return this.bindClient(clientMac, '');
  }

  // ============================================================
  // Node management
  //
  // The AiMesh UI's pattern (from /js/httpApi.js + AiMesh.asp inline JS):
  //
  //   manage_set_config(data, nodeMac):
  //     httpApi.nvramSet({
  //       config: JSON.stringify(data),
  //       re_mac: nodeMac,
  //       action_mode: "config_changed"
  //     })  →  POST /applyapp.cgi
  //
  // This is fundamentally different from the legacy form-page apply flow.
  // ============================================================

  /**
   * Push a config-tree change to a specific mesh node.
   * `config` is the per-node sub-tree that gets merged into node.config server-side.
   *
   * Examples:
   *   setNodeConfig(mac, { misc: { cfg_alias: 'Living Room' } })
   *   setNodeConfig(mac, { central_led: { bc_ledLv: '0' } })
   *   setNodeConfig(mac, { prefer_ap: { amas_wlc_target_bssid: '<XX:XX:...' } })
   */
  async setNodeConfig(nodeMac: string, config: Record<string, Record<string, string>>): Promise<void> {
    await this.applyApp({
      action_mode: 'config_changed',
      re_mac: nodeMac.toUpperCase(),
      config: JSON.stringify(config),
    });
  }

  /**
   * Toggle the LED on a mesh node.
   *
   * Two distinct paths depending on whether the target is the master (the
   * device this client is logged into) or a downstream mesh node:
   *
   *   - Master:  nvramSet({led_val, rc_service: 'ctrl_led', action_mode: 'apply'})
   *   - Node:    config_changed with { central_led: { bc_ledLv: <0..3> } }
   *
   * `bc_ledLv` is a brightness level (0=off, 3=full) — not a boolean. We map
   * `enabled=true` → '3' and `enabled=false` → '0' for a boolean-style API.
   */
  async setLed(nodeMac: string, enabled: boolean): Promise<void> {
    const masterMac = await this.getMasterMac();
    const isMaster = masterMac && nodeMac.toUpperCase() === masterMac.toUpperCase();

    if (isMaster) {
      await this.applyApp({
        led_val: enabled ? '1' : '0',
        rc_service: 'ctrl_led',
        action_mode: 'apply',
      });
    } else {
      await this.setNodeConfig(nodeMac, {
        central_led: { bc_ledLv: enabled ? '3' : '0' },
      });
    }
  }

  /** Cache the master MAC so we don't fetch get_cfg_clientlist every LED toggle. */
  private cachedMasterMac = '';
  private cachedMasterMacAt = 0;
  private async getMasterMac(): Promise<string> {
    const now = Date.now();
    if (this.cachedMasterMac && (now - this.cachedMasterMacAt) < 60_000) {
      return this.cachedMasterMac;
    }
    try {
      const nodes = await this.getNodes();
      // The master is at level 0 / re_path 0 in cfg_clientlist.
      const master = nodes.find(n => n.level === '0' || n.re_path === '0') ?? nodes[0];
      if (master) {
        this.cachedMasterMac = master.mac;
        this.cachedMasterMacAt = now;
        return master.mac;
      }
    } catch { /* fall through */ }
    return '';
  }

  /**
   * Set the global mesh backhaul connection-priority mode.
   *
   * This writes the master's `amas_eap_bhmode` nvram, which is a 4-character
   * bitmask (one digit per band slot). The AiMesh UI exposes two presets:
   *
   *   - 'auto'      → '3100'  (auto, ethernet preferred)
   *   - 'wan_only'  → '0000'  (no wireless backhaul; 1G WAN only)
   *
   * Custom masks can be passed as a 4-digit string. This is per-master,
   * not per-node — it controls the whole mesh's backhaul behavior.
   */
  async setBackhaulMode(mode: 'auto' | 'wan_only' | string): Promise<void> {
    const mask =
      mode === 'auto' ? '3100' :
      mode === 'wan_only' ? '0000' :
      mode;
    await this.applyApp({
      amas_eap_bhmode: mask,
      action_mode: 'apply',
      rc_service: 'restart_wireless',
    });
    // restart_wireless flaps httpd briefly; treat session as invalidated.
    this.sessionCookie = '';
  }

  /**
   * Set a per-node preferred wireless uplink AP. Pass an empty string to
   * clear (return to auto).
   *
   * Newer firmwares advertise `prefer_node_apply` capability and accept a
   * dedicated action_mode; older ones go through the generic config_changed
   * path. We try the dedicated path first.
   */
  async setPreferredUplink(nodeMac: string, targetBssid: string): Promise<void> {
    const target = targetBssid.toUpperCase();
    try {
      await this.applyApp({
        action_mode: 'prefer_node_apply',
        re_mac: nodeMac.toUpperCase(),
        target_bssid: target,
      });
      return;
    } catch (e) {
      // fall through to legacy config_changed path
    }
    // Legacy path: write into per-node config.prefer_ap. The leading '<' is
    // the wire format the firmware expects (tagged-list separator).
    const tagged = target ? `<${target}` : '';
    await this.setNodeConfig(nodeMac, {
      prefer_ap: { amas_wlc_target_bssid: tagged },
    });
  }

  /**
   * Reboot a single mesh node (or the master, if its MAC is passed).
   * Per AiMesh.asp the per-node reboot is `device_list=<MAC>` + `device_reboot`.
   */
  async rebootNode(nodeMac: string): Promise<void> {
    await this.applyApp({
      action_mode: 'device_reboot',
      device_list: nodeMac.toUpperCase(),
    });
  }

  /** Reboot every device in the mesh (master + all nodes). */
  async rebootMesh(): Promise<void> {
    await this.applyApp({ action_mode: 'device_reboot' });
  }

  /**
   * Remove a node from the AiMesh system, factory-resetting it.
   * UI: trash icon → nvramSet({slave_mac, action_mode: 'reset_default'}).
   */
  async removeNode(nodeMac: string): Promise<void> {
    await this.applyApp({
      action_mode: 'reset_default',
      slave_mac: nodeMac.toUpperCase(),
    });
  }

  // ============================================================
  // Low-level write paths
  //
  // Two endpoints exist on ASUS firmware:
  //
  //   /applyapp.cgi   — JSON-style nvram_set used by the modern AiMesh UI
  //                     for all per-node config, LED, sta_binding, force_roaming,
  //                     prefer_node_apply, device_reboot, reset_default, etc.
  //                     (httpApi.nvramSet posts here).
  //
  //   /start_apply.htm — legacy form-submission endpoint used by the old
  //                      Wireless / LAN / Guest Network / Radio settings
  //                      pages, which submit large numbers of nvram fields
  //                      at once with an action_script restart hook.
  //
  // Behavior notes:
  //   - The session cookie remains valid across both kinds of writes —
  //     do NOT clear it after every call (older code did, which created a
  //     guaranteed failure window between the 15s cooldown and 30s login
  //     rate-limit).
  //   - We still honor a short cooldown after writes that may bounce httpd
  //     (anything with rc_service=restart_*).
  // ============================================================

  /** POST to /applyapp.cgi (modern ajax-style write). Returns response body. */
  private async applyApp(params: Record<string, string>): Promise<string> {
    return this.postWrite('/applyapp.cgi', params, /* invalidatesSession */ false);
  }

  /** POST to /start_apply.htm (legacy form-submission write). Returns response body. */
  private async apply(params: Record<string, string>): Promise<string> {
    // Form-page writes typically restart wireless / firewall, which can flap
    // httpd briefly. Treat the session as potentially invalidated.
    const restarts = /restart_/.test(params.rc_service ?? '') || /restart_/.test(params.action_script ?? '');
    return this.postWrite('/start_apply.htm', params, restarts);
  }

  private async postWrite(path: string, params: Record<string, string>, invalidatesSession: boolean): Promise<string> {
    if (!await this.ensureAuth()) {
      throw new AsusError('Not authenticated', 'AUTH_FAILED');
    }

    const args = [
      '-sk', '-X', 'POST',
      '-H', `Cookie: ${this.sessionCookie}`,
      '-H', `user-agent: ${USER_AGENT}`,
      '-H', `Referer: ${this.baseUrl}/AiMesh.asp`,
      `${this.baseUrl}${path}`
    ];

    for (const [key, val] of Object.entries(params)) {
      args.push('--data-urlencode', `${key}=${val}`);
    }

    const { stdout } = await exec('curl', args, { timeout: this.timeout });

    this.cooldownUntil = Date.now() + COOLDOWN_DURATION;
    this.cache.clear();

    if (looksLikeLoginRedirect(stdout)) {
      this.sessionCookie = '';
      throw new AsusError('Session expired during apply', 'SESSION_EXPIRED');
    }

    if (invalidatesSession) {
      // Restart of httpd may have rotated the session — force a re-login on next call.
      this.sessionCookie = '';
    }

    return stdout;
  }

  // ============================================================
  // Node stats (temperature, CPU/RAM, ports)
  // ============================================================

  /** Fetch a raw endpoint (not appGet.cgi hook). Returns raw text. */
  private async fetchEndpoint(path: string, method: 'GET' | 'POST' = 'GET'): Promise<string> {
    if (!await this.ensureAuth()) {
      throw new AsusError('Not authenticated', 'AUTH_FAILED');
    }

    const now = Date.now();
    const cached = this.cache.get(`ep:${path}`);
    if (cached && (now - cached.ts) < CACHE_TTL) return cached.data;

    const args = [
      '-sk',
      method === 'GET' ? '-G' : '-X', method === 'GET' ? '' : 'POST',
      '-H', `Cookie: ${this.sessionCookie}`,
      '-H', `user-agent: ${USER_AGENT}`,
      `${this.baseUrl}/${path}`
    ].filter(Boolean);

    const { stdout } = await exec('curl', args, { timeout: this.timeout });

    if (looksLikeLoginRedirect(stdout)) {
      this.sessionCookie = '';
      if (await this.login()) return this.fetchEndpoint(path, method);
      throw new AsusError('Session expired', 'SESSION_EXPIRED');
    }

    this.cache.set(`ep:${path}`, { data: stdout, ts: now });
    return stdout;
  }

  /** Parse JS variable assignments from HTML/ASP responses. */
  private parseJsVars(html: string): Record<string, string> {
    const vars: Record<string, string> = {};
    const regex = /(\w+)\s*=\s*["']([^"']*)["']/g;
    let m;
    while ((m = regex.exec(html)) !== null) {
      vars[m[1]] = m[2];
    }
    return vars;
  }

  /** Get temperature readings from all radios + CPU. */
  async getTemperature(): Promise<NodeTemperature> {
    const html = await this.fetchEndpoint('ajax_coretmp.asp');
    const vars = this.parseJsVars(html);
    const temp: NodeTemperature = {};

    // CPU temperature
    const cpuVal = vars['curr_cpuTemp'] || vars['curr_coreTmp_cpu'];
    if (cpuVal) temp.cpu = parseFloat(cpuVal.replace(/&deg;C/g, ''));

    // Radio temperatures — type 1: curr_coreTmp_2_raw, curr_coreTmp_5_raw, curr_coreTmp_52_raw
    if (vars['curr_coreTmp_5_raw']) {
      temp['2G'] = parseFloat(vars['curr_coreTmp_2_raw'] ?? '0');
      temp['5G'] = parseFloat(vars['curr_coreTmp_5_raw'] ?? '0');
      if (vars['curr_coreTmp_52_raw']) temp['5G2'] = parseFloat(vars['curr_coreTmp_52_raw']);
    }
    // Type 2: curr_coreTmp_0_raw through curr_coreTmp_3_raw
    else if (vars['curr_coreTmp_0_raw']) {
      temp['2G'] = parseFloat(vars['curr_coreTmp_0_raw'] ?? '0');
      temp['5G'] = parseFloat(vars['curr_coreTmp_1_raw'] ?? '0');
      if (vars['curr_coreTmp_2_raw']) temp['5G2'] = parseFloat(vars['curr_coreTmp_2_raw']);
      if (vars['curr_coreTmp_3_raw']) temp['6G'] = parseFloat(vars['curr_coreTmp_3_raw']);
    }
    // Type 3: curr_coreTmp_wl0_raw through curr_coreTmp_wl3_raw
    else if (vars['curr_coreTmp_wl0_raw']) {
      temp['2G'] = parseFloat(vars['curr_coreTmp_wl0_raw'] ?? '0');
      temp['5G'] = parseFloat(vars['curr_coreTmp_wl1_raw'] ?? '0');
      if (vars['curr_coreTmp_wl2_raw']) temp['5G2'] = parseFloat(vars['curr_coreTmp_wl2_raw']);
      if (vars['curr_coreTmp_wl3_raw']) temp['6G'] = parseFloat(vars['curr_coreTmp_wl3_raw']);
    }

    return temp;
  }

  /** Get CPU usage and memory stats. */
  async getSystemStats(): Promise<NodeSystemStats> {
    const data = await this.fetch<{
      cpu_usage: Record<string, string>;
      memory_usage: Record<string, string>;
    }>('cpu_usage(appobj)%3Bmemory_usage(appobj)');

    const cpu = data.cpu_usage ?? {};
    const mem = data.memory_usage ?? {};

    // CPU: cpu1_total, cpu1_usage, cpu2_total, cpu2_usage, ...
    let totalAll = 0, usedAll = 0;
    for (const [k, v] of Object.entries(cpu)) {
      if (k.endsWith('_total')) totalAll += parseInt(v) || 0;
      if (k.endsWith('_usage')) usedAll += parseInt(v) || 0;
    }

    return {
      cpu: { total: totalAll, used: usedAll },
      memory: {
        total: parseInt(mem.mem_total ?? '0') * 1024,
        free: parseInt(mem.mem_free ?? '0') * 1024,
        used: parseInt(mem.mem_used ?? '0') * 1024,
      },
      loadAvg: []
    };
  }

  /** Convert numeric Mbps to PortSpeed label. */
  private static mbpsToSpeed(mbps: number): PortSpeed {
    if (mbps >= 10000) return '10G';
    if (mbps >= 5000) return '5G';
    if (mbps >= 2500) return '2.5G';
    if (mbps >= 1000) return '1G';
    if (mbps >= 100) return '100M';
    if (mbps >= 10) return '10M';
    return 'down';
  }

  /** Get ethernet port status for all AiMesh nodes via get_port_status.cgi. */
  async getPortStatus(): Promise<Record<string, PortInfo[]>> {
    const raw = await this.fetchEndpoint('get_port_status.cgi?node_mac=all', 'GET');

    let data: Record<string, unknown>;
    try {
      const cleaned = raw.replace(/^[^{]*/, '').replace(/;?\s*$/, '');
      data = JSON.parse(cleaned);
    } catch {
      return {};
    }

    const result: Record<string, PortInfo[]> = {};

    // The response has port_info keyed by MAC, each with ports like L1, W0, U1
    // Each port: { cap: number, link_rate: number (Mbps), max_rate: number (Mbps), is_on: 0|1, devices?: ... }
    const portInfo = (data.port_info ?? data) as Record<string, Record<string, unknown>>;

    for (const [nodeMac, nodePortsRaw] of Object.entries(portInfo)) {
      if (typeof nodePortsRaw !== 'object' || !nodePortsRaw) continue;
      if (nodeMac === 'node_info') continue; // skip metadata

      const nodePorts = nodePortsRaw as Record<string, unknown>;
      const ports: PortInfo[] = [];

      for (const [portKey, portVal] of Object.entries(nodePorts)) {
        if (!portKey || portKey.length < 2) continue;

        const typeChar = portKey.charAt(0).toUpperCase();
        const id = parseInt(portKey.substring(1)) || 0;
        const type: PortInfo['type'] =
          typeChar === 'W' ? 'wan' :
          typeChar === 'U' ? 'usb' :
          typeChar === 'S' ? 'sfp' : 'lan';

        if (typeof portVal === 'object' && portVal !== null) {
          // New format: { cap, link_rate, max_rate, is_on }
          const pv = portVal as Record<string, unknown>;
          const linkRate = Number(pv.link_rate) || 0;
          const maxRate = Number(pv.max_rate) || 0;
          const isOn = pv.is_on === 1 || pv.is_on === '1' || pv.is_on === true;
          const speed = AsusAiMeshClient.mbpsToSpeed(linkRate);
          const maxSpd = AsusAiMeshClient.mbpsToSpeed(maxRate);

          ports.push({ type, id, state: isOn && speed !== 'down', speed, maxSpeed: maxSpd });
        } else if (typeof portVal === 'string') {
          // Legacy format: letter code ('G', 'Q', 'M', 'X')
          const CODES: Record<string, PortSpeed> = { t: '10M', M: '100M', G: '1G', Q: '2.5G', F: '5G', T: '10G', X: 'down' };
          const speed = CODES[portVal] ?? ('unknown' as PortSpeed);
          ports.push({ type, id, state: speed !== 'down' && speed !== 'unknown', speed });
        }
      }

      if (ports.length > 0) {
        // Sort: WAN first, then LAN by id
        ports.sort((a, b) => {
          if (a.type !== b.type) return a.type === 'wan' ? -1 : b.type === 'wan' ? 1 : 0;
          return a.id - b.id;
        });
        result[nodeMac.toLowerCase()] = ports;
      }
    }

    return result;
  }

  /** Get sysinfo (load averages, memory breakdown, connections). */
  async getSysinfo(): Promise<{ loadAvg: number[]; connections: number }> {
    const raw = await this.fetchEndpoint('ajax_sysinfo.asp', 'POST');

    // Parse key=value format: "cpu_stats_arr = [...];\nmem_stats_arr = [...];\n..."
    const getArr = (name: string): string[] => {
      const match = raw.match(new RegExp(`${name}\\s*=\\s*\\[([^\\]]+)\\]`));
      if (!match) return [];
      return match[1].split(',').map(s => s.trim().replace(/"/g, ''));
    };

    const cpuStats = getArr('cpu_stats_arr');
    const connStats = getArr('conn_stats_arr');

    return {
      loadAvg: cpuStats.slice(0, 3).map(Number).filter(n => !isNaN(n)),
      connections: parseInt(connStats[0] ?? '0') || 0
    };
  }

  /** Get all node stats (temperature, CPU/RAM, ports) for the whole mesh. */
  async getAllNodeStats(): Promise<NodeStats[]> {
    const [temp, system, sysinfo, ports, nodes] = await Promise.all([
      this.getTemperature().catch(() => null),
      this.getSystemStats().catch(() => null),
      this.getSysinfo().catch(() => null),
      this.getPortStatus().catch(() => ({} as Record<string, PortInfo[]>)),
      this.getNodes().catch(() => [])
    ]);

    // Merge load averages into system stats
    if (system && sysinfo) {
      system.loadAvg = sysinfo.loadAvg;
    }

    return nodes.map(n => {
      const mac = n.mac.toLowerCase();
      const isMain = n.re_path === '0' || (!n.pap2g && !n.pap5g && !n.pap6g);
      const stats: NodeStats = { mac };

      // CPU/temp/sysinfo only for main node (these endpoints query the connected router)
      if (isMain) {
        if (temp) stats.temperature = temp;
        if (system) stats.system = system;
      }

      // Ports are per-node
      if (ports[mac]) stats.ports = ports[mac];
      if (!stats.ports) {
        for (const [k, v] of Object.entries(ports)) {
          if (k.toLowerCase() === mac) { stats.ports = v; break; }
        }
      }

      return stats;
    });
  }

  // ============================================================
  // WiFi / Guest / Radio configuration
  // ============================================================

  private static BAND_NAMES: Record<number, string> = { 0: '2G', 1: '5G', 2: '5G2', 3: '6G' };

  /** Build nvram_get hook string for multiple keys. */
  private nvramHook(keys: string[]): string {
    return keys.map(k => `nvram_get(${k})`).join('%3B');
  }

  /**
   * Returns the band indices the *master* actually has radios for.
   *
   * `wl_nband_info()` returns ASUS's authoritative band capabilities — an array
   * where each slot is the nband code for that wl_unit (1=5G, 2=2G, 4=6G, etc).
   * Empty/missing slots mean the radio doesn't exist on this hardware.
   *
   * Falls back to `band_num` nvram (count) if the hook isn't available, and
   * finally to all 3 bands if neither responds — at which point downstream
   * `b.ssid` filters will catch the nonsense.
   *
   * Cached for 60s; band count doesn't change at runtime.
   */
  private cachedBands?: number[];
  private cachedBandsAt = 0;
  private async getAvailableBands(): Promise<number[]> {
    const now = Date.now();
    if (this.cachedBands && (now - this.cachedBandsAt) < 60_000) return this.cachedBands;

    let bands: number[] = [];
    try {
      const r = await this.fetch<{ wl_nband_info: string[] }>('wl_nband_info()');
      if (Array.isArray(r.wl_nband_info)) {
        bands = r.wl_nband_info.map((v, i) => v ? i : -1).filter(i => i >= 0);
      }
    } catch { /* fall through */ }

    if (!bands.length) {
      try {
        const r = await this.fetch<{ band_num: string }>('nvram_get(band_num)');
        const n = parseInt(r.band_num ?? '0');
        if (n > 0) bands = Array.from({ length: n }, (_, i) => i);
      } catch { /* fall through */ }
    }

    if (!bands.length) bands = [0, 1, 2]; // last-ditch fallback
    this.cachedBands = bands;
    this.cachedBandsAt = now;
    return bands;
  }

  /** Public: list of band indices the master actually has radios for. */
  async getBandIndices(): Promise<number[]> {
    return this.getAvailableBands();
  }

  /** Get WiFi configuration for all bands the master actually has. */
  async getWifiConfig(): Promise<WifiBandConfig[]> {
    const bands = await this.getAvailableBands();
    const keys = bands.flatMap(i => [
      `wl${i}_ssid`, `wl${i}_wpa_psk`, `wl${i}_auth_mode_x`,
      `wl${i}_crypto`, `wl${i}_closed`, `wl${i}_mfp`, `wl${i}_radio`
    ]);
    const data = await this.fetch<Record<string, string>>(this.nvramHook(keys));

    return bands.map(i => ({
      bandIndex: i,
      band: AsusAiMeshClient.BAND_NAMES[i] ?? `${i}`,
      ssid: data[`wl${i}_ssid`] ?? '',
      password: data[`wl${i}_wpa_psk`] ?? '',
      authMode: data[`wl${i}_auth_mode_x`] ?? 'psk2',
      crypto: data[`wl${i}_crypto`] ?? 'aes',
      hidden: data[`wl${i}_closed`] === '1',
      mfp: data[`wl${i}_mfp`] ?? '0',
      enabled: data[`wl${i}_radio`] !== '0',
    }));
  }

  /** Set WiFi config for a specific band. */
  async setWifiConfig(bandIndex: number, config: Partial<WifiBandConfig>): Promise<void> {
    const params: Record<string, string> = {
      action_mode: 'apply',
      rc_service: 'restart_wireless',
    };
    if (config.ssid !== undefined) params[`wl${bandIndex}_ssid`] = config.ssid;
    if (config.password !== undefined) params[`wl${bandIndex}_wpa_psk`] = config.password;
    if (config.authMode !== undefined) params[`wl${bandIndex}_auth_mode_x`] = config.authMode;
    if (config.crypto !== undefined) params[`wl${bandIndex}_crypto`] = config.crypto;
    if (config.hidden !== undefined) params[`wl${bandIndex}_closed`] = config.hidden ? '1' : '0';
    if (config.mfp !== undefined) params[`wl${bandIndex}_mfp`] = config.mfp;
    if (config.enabled !== undefined) params[`wl${bandIndex}_radio`] = config.enabled ? '1' : '0';
    await this.applyApp(params);
    // restart_wireless flaps httpd; force re-login on next call.
    this.sessionCookie = '';
  }

  /** Get guest network configuration for bands the master actually has. */
  async getGuestConfig(): Promise<GuestNetworkConfig[]> {
    const bands = await this.getAvailableBands();
    const guests = [1, 2, 3];
    const keys = bands.flatMap(i => guests.flatMap(g => [
      `wl${i}.${g}_bss_enabled`, `wl${i}.${g}_ssid`, `wl${i}.${g}_wpa_psk`,
      `wl${i}.${g}_auth_mode_x`, `wl${i}.${g}_ap_isolate`, `wl${i}.${g}_lanaccess`,
      `wl${i}.${g}_bw_enabled`, `wl${i}.${g}_bw_dl`, `wl${i}.${g}_bw_ul`,
      `wl${i}.${g}_expire`, `wl${i}.${g}_bss_maxassoc`, `wl${i}.${g}_closed`
    ]));
    const data = await this.fetch<Record<string, string>>(this.nvramHook(keys));

    const result: GuestNetworkConfig[] = [];
    for (const i of bands) {
      for (const g of guests) {
        const prefix = `wl${i}.${g}`;
        result.push({
          bandIndex: i,
          band: AsusAiMeshClient.BAND_NAMES[i] ?? `${i}`,
          guestId: g,
          enabled: data[`${prefix}_bss_enabled`] === '1',
          ssid: data[`${prefix}_ssid`] ?? '',
          password: data[`${prefix}_wpa_psk`] ?? '',
          authMode: data[`${prefix}_auth_mode_x`] ?? 'psk2',
          isolation: data[`${prefix}_ap_isolate`] === '1',
          lanAccess: data[`${prefix}_lanaccess`] === 'on',
          bwLimitEnabled: data[`${prefix}_bw_enabled`] === '1',
          bwLimitDown: parseInt(data[`${prefix}_bw_dl`] ?? '0') || 0,
          bwLimitUp: parseInt(data[`${prefix}_bw_ul`] ?? '0') || 0,
          expire: parseInt(data[`${prefix}_expire`] ?? '0') || 0,
          maxClients: parseInt(data[`${prefix}_bss_maxassoc`] ?? '0') || 0,
          hidden: data[`${prefix}_closed`] === '1',
        });
      }
    }
    return result;
  }

  /** Set guest network config. */
  async setGuestConfig(bandIndex: number, guestId: number, config: Partial<GuestNetworkConfig>): Promise<void> {
    const prefix = `wl${bandIndex}.${guestId}`;
    const params: Record<string, string> = {
      action_mode: 'apply',
      rc_service: 'restart_wireless;restart_firewall',
    };
    if (config.enabled !== undefined) params[`${prefix}_bss_enabled`] = config.enabled ? '1' : '0';
    if (config.ssid !== undefined) params[`${prefix}_ssid`] = config.ssid;
    if (config.password !== undefined) params[`${prefix}_wpa_psk`] = config.password;
    if (config.authMode !== undefined) params[`${prefix}_auth_mode_x`] = config.authMode;
    if (config.isolation !== undefined) params[`${prefix}_ap_isolate`] = config.isolation ? '1' : '0';
    if (config.lanAccess !== undefined) params[`${prefix}_lanaccess`] = config.lanAccess ? 'on' : 'off';
    if (config.bwLimitEnabled !== undefined) params[`${prefix}_bw_enabled`] = config.bwLimitEnabled ? '1' : '0';
    if (config.bwLimitDown !== undefined) params[`${prefix}_bw_dl`] = String(config.bwLimitDown);
    if (config.bwLimitUp !== undefined) params[`${prefix}_bw_ul`] = String(config.bwLimitUp);
    if (config.expire !== undefined) params[`${prefix}_expire`] = String(config.expire);
    if (config.maxClients !== undefined) params[`${prefix}_bss_maxassoc`] = String(config.maxClients);
    if (config.hidden !== undefined) params[`${prefix}_closed`] = config.hidden ? '1' : '0';
    await this.applyApp(params);
    this.sessionCookie = '';
  }

  /** Get radio configuration for bands the master actually has. */
  async getRadioConfig(): Promise<RadioBandConfig[]> {
    const bands = await this.getAvailableBands();
    const keys = bands.flatMap(i => [
      `wl${i}_channel`, `wl${i}_bw`, `wl${i}_chanspec`,
      `wl${i}_nmode_x`, `wl${i}_country_code`, `wl${i}_radio`
    ]);
    const data = await this.fetch<Record<string, string>>(this.nvramHook(keys));

    return bands.map(i => ({
      bandIndex: i,
      band: AsusAiMeshClient.BAND_NAMES[i] ?? `${i}`,
      enabled: data[`wl${i}_radio`] !== '0',
      channel: parseInt(data[`wl${i}_channel`] ?? '0') || 0,
      bandwidth: data[`wl${i}_bw`] ?? '0',
      countryCode: data[`wl${i}_country_code`] ?? '',
    }));
  }

  /** Set radio config for a specific band. */
  async setRadioConfig(bandIndex: number, config: Partial<RadioBandConfig>): Promise<void> {
    const params: Record<string, string> = {
      action_mode: 'apply',
      rc_service: 'restart_wireless',
    };
    if (config.enabled !== undefined) params[`wl${bandIndex}_radio`] = config.enabled ? '1' : '0';
    if (config.channel !== undefined) params[`wl${bandIndex}_channel`] = String(config.channel);
    if (config.bandwidth !== undefined) params[`wl${bandIndex}_bw`] = config.bandwidth;
    if (config.countryCode !== undefined) params[`wl${bandIndex}_country_code`] = config.countryCode;
    await this.applyApp(params);
    this.sessionCookie = '';
  }

  /** Search for discoverable AiMesh nodes (onboarding). */
  async searchNodes(): Promise<OnboardingNode[]> {
    // First try the structured hook (modern firmwares).
    try {
      const data = await this.fetch<{ get_onboardinglist?: Record<string, Record<string, Record<string, string>>> }>(
        'get_onboardinglist()'
      );
      if (data.get_onboardinglist && typeof data.get_onboardinglist === 'object') {
        const out: OnboardingNode[] = [];
        // Shape is { papMac: { reMac: { rssi, source, type, ... } } }
        for (const reByMac of Object.values(data.get_onboardinglist)) {
          for (const [reMac, info] of Object.entries(reByMac)) {
            out.push({
              mac: reMac,
              model: info.ui_model_name ?? info.model_name ?? '',
              ip: info.ip,
              fwVer: info.fwver,
              signal: info.rssi ? parseInt(info.rssi) : undefined,
            });
          }
        }
        if (out.length) return out;
      }
    } catch { /* fall through to ajax_onboarding.asp */ }

    // Legacy fallback: scrape the ASP-rendered page for the JS variable.
    const raw = await this.fetchEndpoint('ajax_onboarding.asp', 'GET');
    const m = raw.match(/get_onboardinglist\s*=\s*'?(\{[\s\S]*?\})'?\s*[;\n]/);
    if (m) {
      try {
        const parsed = JSON.parse(m[1]);
        const out: OnboardingNode[] = [];
        for (const reByMac of Object.values(parsed as Record<string, Record<string, Record<string, string>>>)) {
          for (const [reMac, info] of Object.entries(reByMac)) {
            out.push({
              mac: reMac,
              model: info.ui_model_name ?? info.model_name ?? '',
              ip: info.ip,
              fwVer: info.fwver,
              signal: info.rssi ? parseInt(info.rssi) : undefined,
            });
          }
        }
        return out;
      } catch { /* malformed */ }
    }
    return [];
  }

  /**
   * Trigger AiMesh onboarding — start scanning for new nodes to pair.
   * The actual node selection happens via cfg_onboarding.cgi after this kicks off.
   */
  async startOnboarding(): Promise<void> {
    await this.applyApp({ action_mode: 'onboarding' });
  }

  /**
   * Add a discovered node to the mesh. Equivalent to clicking a candidate in
   * the onboarding page — initiates the pairing handshake on the master.
   */
  async addNode(mac: string): Promise<void> {
    await this.applyApp({
      action_mode: 'ob_selection',
      new_re_mac: mac.toUpperCase(),
    });
  }

  // ============================================================
  // System / Administration (Advanced_System_Content.asp)
  // ============================================================

  async getSystemConfig(): Promise<SystemConfig> {
    const keys = [
      'time_zone', 'time_zone_dst', 'time_zone_dstoff',
      'ntp_server0',
      'telnetd_enable', 'sshd_enable', 'sshd_port', 'sshd_pass', 'sshd_authkeys',
      'http_lanport', 'https_lanport', 'http_enable', 'http_autologout',
      'captcha_enable', 'pwrsave_mode',
      'reboot_schedule_enable', 'reboot_schedule',
    ];
    const d = await this.fetch<Record<string, string>>(this.nvramHook(keys));

    // ASUS encodes the reboot schedule as 11 chars: 7 day flags (Sun..Sat) + 4 chars HHMM.
    // Example: '11111110830' = Sun-Sat all enabled, 08:30. We accept variable formats.
    const sched = d.reboot_schedule ?? '';
    const days = sched.length >= 7 ? sched.slice(0, 7) : '0000000';
    const timeStr = sched.length >= 11 ? sched.slice(7, 11) : '0000';
    const hour = parseInt(timeStr.slice(0, 2)) || 0;
    const minute = parseInt(timeStr.slice(2, 4)) || 0;

    // dstoff format is "M3.4.0/3,M10.5.0/4" — start,end
    const [dstStart = '', dstEnd = ''] = (d.time_zone_dstoff ?? '').split(',');

    return {
      timezone: d.time_zone ?? '',
      dstEnabled: d.time_zone_dst === '1',
      dstStart, dstEnd,
      ntpServer: d.ntp_server0 ?? 'pool.ntp.org',
      telnetEnabled: d.telnetd_enable === '1',
      sshMode: (parseInt(d.sshd_enable ?? '0') as 0 | 1 | 2),
      sshPort: parseInt(d.sshd_port ?? '22') || 22,
      sshPasswordAuth: d.sshd_pass !== '0',
      sshAuthKeys: d.sshd_authkeys ?? '',
      httpLanPort: parseInt(d.http_lanport ?? '80') || 80,
      httpsLanPort: parseInt(d.https_lanport ?? '8443') || 8443,
      httpEnable: (parseInt(d.http_enable ?? '2') as 0 | 1 | 2),
      httpAutoLogout: parseInt(d.http_autologout ?? '30') || 30,
      captchaEnabled: d.captcha_enable === '1',
      powerSaveMode: (parseInt(d.pwrsave_mode ?? '0') as 0 | 1 | 2),
      rebootSchedule: { enabled: d.reboot_schedule_enable === '1', days, hour, minute },
    };
  }

  /**
   * Apply a partial System config update. Only provided fields are written.
   *
   * Categorizes the change to pick the right `rc_service` restart hook:
   * - timezone/NTP/DST     → restart_time
   * - telnet/SSH/HTTP      → restart_telnetd / restart_sshd / restart_httpd
   * - reboot schedule      → just persists nvram (no restart)
   * - power save / captcha → just nvram
   *
   * Multiple categories in one call get their restarts joined with ';'.
   */
  async setSystemConfig(config: Partial<SystemConfig>): Promise<void> {
    const params: Record<string, string> = { action_mode: 'apply' };
    const restarts = new Set<string>();

    if (config.timezone !== undefined) { params.time_zone = config.timezone; restarts.add('restart_time'); }
    if (config.dstEnabled !== undefined) { params.time_zone_dst = config.dstEnabled ? '1' : '0'; restarts.add('restart_time'); }
    if (config.dstStart !== undefined || config.dstEnd !== undefined) {
      // Need both halves; fall back to current value if only one was provided.
      const cur = await this.getSystemConfig();
      const start = config.dstStart ?? cur.dstStart;
      const end = config.dstEnd ?? cur.dstEnd;
      params.time_zone_dstoff = `${start},${end}`;
      restarts.add('restart_time');
    }
    if (config.ntpServer !== undefined) { params.ntp_server0 = config.ntpServer; restarts.add('restart_time'); }

    if (config.telnetEnabled !== undefined) { params.telnetd_enable = config.telnetEnabled ? '1' : '0'; restarts.add('restart_telnetd'); }
    if (config.sshMode !== undefined) { params.sshd_enable = String(config.sshMode); restarts.add('restart_sshd'); }
    if (config.sshPort !== undefined) { params.sshd_port = String(config.sshPort); restarts.add('restart_sshd'); }
    if (config.sshPasswordAuth !== undefined) { params.sshd_pass = config.sshPasswordAuth ? '1' : '0'; restarts.add('restart_sshd'); }
    if (config.sshAuthKeys !== undefined) { params.sshd_authkeys = config.sshAuthKeys; restarts.add('restart_sshd'); }

    if (config.httpLanPort !== undefined) { params.http_lanport = String(config.httpLanPort); restarts.add('restart_httpd'); }
    if (config.httpsLanPort !== undefined) { params.https_lanport = String(config.httpsLanPort); restarts.add('restart_httpd'); }
    if (config.httpEnable !== undefined) { params.http_enable = String(config.httpEnable); restarts.add('restart_httpd'); }
    if (config.httpAutoLogout !== undefined) params.http_autologout = String(config.httpAutoLogout);
    if (config.captchaEnabled !== undefined) params.captcha_enable = config.captchaEnabled ? '1' : '0';
    if (config.powerSaveMode !== undefined) params.pwrsave_mode = String(config.powerSaveMode);

    if (config.rebootSchedule !== undefined) {
      const s = config.rebootSchedule;
      const days = (s.days ?? '0000000').padEnd(7, '0').slice(0, 7);
      const hh = String(s.hour ?? 0).padStart(2, '0');
      const mm = String(s.minute ?? 0).padStart(2, '0');
      params.reboot_schedule_enable = s.enabled ? '1' : '0';
      params.reboot_schedule = `${days}${hh}${mm}`;
    }

    if (restarts.size) params.rc_service = Array.from(restarts).join(';');

    await this.applyApp(params);
    // Restarting httpd will rotate the session.
    if (restarts.has('restart_httpd')) this.sessionCookie = '';
  }

  // ============================================================
  // Firmware
  // ============================================================

  async getFirmwareStatus(): Promise<FirmwareStatus> {
    const keys = [
      'firmver', 'buildno', 'extendno',
      'webs_state_info', 'webs_state_REQinfo', 'webs_state_flag',
      'webs_state_update', 'webs_state_error',
      'webs_update_enable', 'webs_update_time', 'webs_update_beta', 'webs_update_ts',
    ];
    const d = await this.fetch<Record<string, string>>(this.nvramHook(keys));

    const current = [d.firmver, d.buildno, d.extendno].filter(Boolean).join('.');
    const latest = (d.webs_state_info ?? '').split('_').slice(-1)[0] || '';
    const lastTs = (d.webs_update_ts ?? '').split('>')[0];

    return {
      current,
      latest: latest && latest !== current ? latest : '',
      autoCheckEnabled: d.webs_update_enable === '1',
      lastCheckedAt: parseInt(lastTs) || 0,
      betaChannel: d.webs_update_beta === '1',
      checkTime: d.webs_update_time ?? '03:00',
      checking: d.webs_state_flag === '1',
    };
  }

  /** Trigger a firmware update check on the router. Poll getFirmwareStatus() to see the result. */
  async checkFirmwareUpdate(): Promise<void> {
    await this.applyApp({ action_mode: 'firmware_check' });
  }

  /** Configure auto-firmware-check schedule. */
  async setFirmwareUpdatePolicy(opts: { autoCheckEnabled?: boolean; betaChannel?: boolean; checkTime?: string }): Promise<void> {
    const params: Record<string, string> = { action_mode: 'apply' };
    if (opts.autoCheckEnabled !== undefined) params.webs_update_enable = opts.autoCheckEnabled ? '1' : '0';
    if (opts.betaChannel !== undefined) params.webs_update_beta = opts.betaChannel ? '1' : '0';
    if (opts.checkTime !== undefined) params.webs_update_time = opts.checkTime;
    await this.applyApp(params);
  }

  // ============================================================
  // Wireless: Professional / Advanced (per band)
  // ============================================================

  async getWirelessAdvanced(bandIndex: number): Promise<WirelessAdvancedConfig> {
    const i = bandIndex;
    const keys = [
      `wl${i}_radio`, `wl${i}_timesched`, `wl${i}_sched`,
      `wl${i}_ap_isolate`, `wl${i}_TxPower`, `wl${i}_user_rssi`,
      `wl${i}_mumimo`, `wl${i}_ofdma`, `wl${i}_txbf`, `wl${i}_itxbf`,
      `wl${i}_bcn`, `wl${i}_rts`, `wl${i}_frag`, `wl${i}_dtim`,
      `wl${i}_wme`, `wl${i}_wme_no_ack`, `wl${i}_wme_apsd`,
    ];
    const d = await this.fetch<Record<string, string>>(this.nvramHook(keys));

    return {
      bandIndex: i,
      band: AsusAiMeshClient.BAND_NAMES[i] ?? `${i}`,
      radioEnabled: d[`wl${i}_radio`] !== '0',
      scheduleEnabled: d[`wl${i}_timesched`] === '1',
      schedule: d[`wl${i}_sched`] ?? '',
      apIsolate: d[`wl${i}_ap_isolate`] === '1',
      txPower: parseInt(d[`wl${i}_TxPower`] ?? '100') || 100,
      rssiThreshold: parseInt(d[`wl${i}_user_rssi`] ?? '-70') || -70,
      muMimo: d[`wl${i}_mumimo`] === '1',
      ofdma: (parseInt(d[`wl${i}_ofdma`] ?? '0') as 0 | 1 | 2 | 3),
      txBeamforming: d[`wl${i}_txbf`] === '1',
      txBeamformingI: d[`wl${i}_itxbf`] === '1',
      beaconInterval: parseInt(d[`wl${i}_bcn`] ?? '100') || 100,
      rtsThreshold: parseInt(d[`wl${i}_rts`] ?? '2347') || 2347,
      fragThreshold: parseInt(d[`wl${i}_frag`] ?? '2346') || 2346,
      dtim: parseInt(d[`wl${i}_dtim`] ?? '1') || 1,
      wmm: (d[`wl${i}_wme`] ?? 'on') as 'on' | 'off' | 'auto',
      wmmNoAck: d[`wl${i}_wme_no_ack`] === 'on',
      wmmApsd: d[`wl${i}_wme_apsd`] === 'on',
    };
  }

  async setWirelessAdvanced(bandIndex: number, c: Partial<WirelessAdvancedConfig>): Promise<void> {
    const i = bandIndex;
    const params: Record<string, string> = {
      action_mode: 'apply',
      rc_service: 'restart_wireless',
    };
    if (c.radioEnabled !== undefined) params[`wl${i}_radio`] = c.radioEnabled ? '1' : '0';
    if (c.scheduleEnabled !== undefined) params[`wl${i}_timesched`] = c.scheduleEnabled ? '1' : '0';
    if (c.schedule !== undefined) params[`wl${i}_sched`] = c.schedule;
    if (c.apIsolate !== undefined) params[`wl${i}_ap_isolate`] = c.apIsolate ? '1' : '0';
    if (c.txPower !== undefined) params[`wl${i}_TxPower`] = String(c.txPower);
    if (c.rssiThreshold !== undefined) params[`wl${i}_user_rssi`] = String(c.rssiThreshold);
    if (c.muMimo !== undefined) params[`wl${i}_mumimo`] = c.muMimo ? '1' : '0';
    if (c.ofdma !== undefined) params[`wl${i}_ofdma`] = String(c.ofdma);
    if (c.txBeamforming !== undefined) params[`wl${i}_txbf`] = c.txBeamforming ? '1' : '0';
    if (c.txBeamformingI !== undefined) params[`wl${i}_itxbf`] = c.txBeamformingI ? '1' : '0';
    if (c.beaconInterval !== undefined) params[`wl${i}_bcn`] = String(c.beaconInterval);
    if (c.rtsThreshold !== undefined) params[`wl${i}_rts`] = String(c.rtsThreshold);
    if (c.fragThreshold !== undefined) params[`wl${i}_frag`] = String(c.fragThreshold);
    if (c.dtim !== undefined) params[`wl${i}_dtim`] = String(c.dtim);
    if (c.wmm !== undefined) params[`wl${i}_wme`] = c.wmm;
    if (c.wmmNoAck !== undefined) params[`wl${i}_wme_no_ack`] = c.wmmNoAck ? 'on' : 'off';
    if (c.wmmApsd !== undefined) params[`wl${i}_wme_apsd`] = c.wmmApsd ? 'on' : 'off';
    await this.applyApp(params);
    this.sessionCookie = '';
  }

  // ============================================================
  // MAC Filter (Advanced_ACL_Content.asp)
  // ============================================================

  async getMacFilter(bandIndex: number): Promise<MacFilterConfig> {
    const i = bandIndex;
    // Use char_to_ascii because mac list values can contain '<' separators that
    // get HTML-escaped in the regular nvram_get response.
    const d = await this.fetch<Record<string, string>>(
      `nvram_get(wl${i}_macmode)%3Bnvram_char_to_ascii(wl${i}_maclist_x,wl${i}_maclist_x)`
    );
    const mode = (d[`wl${i}_macmode`] ?? 'disabled') as MacFilterMode;
    const raw = decodeURIComponent(d[`wl${i}_maclist_x`] ?? '');
    // ASUS uses '<' as separator and '>' as field separator within an entry.
    const list = raw.split('<').filter(Boolean).map(entry => entry.split('>')[0]);
    return {
      bandIndex: i,
      band: AsusAiMeshClient.BAND_NAMES[i] ?? `${i}`,
      mode,
      list,
    };
  }

  async setMacFilter(bandIndex: number, mode: MacFilterMode, list: string[]): Promise<void> {
    const i = bandIndex;
    // Encode the list back to ASUS format. Each entry is just the MAC.
    const encoded = list.map(m => '<' + m.toUpperCase()).join('');
    await this.applyApp({
      action_mode: 'apply',
      rc_service: 'restart_wireless',
      [`wl${i}_macmode`]: mode,
      [`wl${i}_maclist_x`]: encoded,
    });
    this.sessionCookie = '';
  }

  // ============================================================
  // Smart Connect (band steering rules)
  // ============================================================

  async getSmartConnect(): Promise<SmartConnectConfig> {
    const bands = ['wl0', 'wl1', 'wl2'];
    const keys = [
      'windows_time_sec', 'bsd_counts', 'dwell_time_sec', 'bsd_bounce_detect',
      ...bands.flatMap(b => [
        `${b}_bsd_steering_policy`,
        `${b}_bsd_sta_select_policy`,
        `${b}_bsd_if_select_policy`,
        `${b}_bsd_if_qualify_policy`,
      ]),
    ];
    const d = await this.fetch<Record<string, string>>(this.nvramHook(keys));
    const collect = (suffix: string): Record<string, string> => Object.fromEntries(
      bands.map(b => [b, d[`${b}_bsd_${suffix}`] ?? '']).filter(([, v]) => v)
    );
    return {
      windowSeconds: parseInt(d.windows_time_sec ?? '100') || 100,
      attempts: parseInt(d.bsd_counts ?? '100') || 100,
      dwellSeconds: parseInt(d.dwell_time_sec ?? '100') || 100,
      bounceDetect: d.bsd_bounce_detect ?? '',
      steeringPolicy: collect('steering_policy'),
      staSelectPolicy: collect('sta_select_policy'),
      ifSelectPolicy: collect('if_select_policy'),
      ifQualifyPolicy: collect('if_qualify_policy'),
    };
  }

  async setSmartConnect(c: Partial<SmartConnectConfig>): Promise<void> {
    const params: Record<string, string> = {
      action_mode: 'apply',
      rc_service: 'restart_wireless',
    };
    if (c.windowSeconds !== undefined) params.windows_time_sec = String(c.windowSeconds);
    if (c.attempts !== undefined) params.bsd_counts = String(c.attempts);
    if (c.dwellSeconds !== undefined) params.dwell_time_sec = String(c.dwellSeconds);
    if (c.bounceDetect !== undefined) params.bsd_bounce_detect = c.bounceDetect;
    const writePolicy = (prefix: string, table?: Record<string, string>) => {
      if (!table) return;
      for (const [b, v] of Object.entries(table)) params[`${b}_bsd_${prefix}`] = v;
    };
    writePolicy('steering_policy', c.steeringPolicy);
    writePolicy('sta_select_policy', c.staSelectPolicy);
    writePolicy('if_select_policy', c.ifSelectPolicy);
    writePolicy('if_qualify_policy', c.ifQualifyPolicy);
    await this.applyApp(params);
    this.sessionCookie = '';
  }

  // ============================================================
  // Switch Control (LAN-side / hardware acceleration)
  // ============================================================

  async getSwitchControl(): Promise<SwitchControlConfig> {
    const keys = [
      'jumbo_frame_enable', 'ctf_disable_force', 'qca_sfe', 'hwnat',
      'gro_disable_force', 'lacp_enabled', 'bonding_policy', 'aqr_link_speed',
    ];
    const d = await this.fetch<Record<string, string>>(this.nvramHook(keys));
    return {
      jumboFrames: d.jumbo_frame_enable === '1',
      ctfEnabled: d.ctf_disable_force !== '0', // ASUS uses inverse: '1' means CTF active
      qcaSfe: d.qca_sfe === '1',
      hwnat: d.hwnat === '1',
      groDisabled: d.gro_disable_force === '1',
      lacpEnabled: d.lacp_enabled === '1',
      bondingPolicy: parseInt(d.bonding_policy ?? '0') || 0,
      aqrLinkSpeed: parseInt(d.aqr_link_speed ?? '0') || 0,
    };
  }

  async setSwitchControl(c: Partial<SwitchControlConfig>): Promise<void> {
    const params: Record<string, string> = {
      action_mode: 'apply',
      rc_service: 'reboot', // switch-control changes typically need a reboot
    };
    if (c.jumboFrames !== undefined) params.jumbo_frame_enable = c.jumboFrames ? '1' : '0';
    if (c.ctfEnabled !== undefined) params.ctf_disable_force = c.ctfEnabled ? '1' : '0';
    if (c.qcaSfe !== undefined) params.qca_sfe = c.qcaSfe ? '1' : '0';
    if (c.hwnat !== undefined) params.hwnat = c.hwnat ? '1' : '0';
    if (c.groDisabled !== undefined) params.gro_disable_force = c.groDisabled ? '1' : '0';
    if (c.lacpEnabled !== undefined) params.lacp_enabled = c.lacpEnabled ? '1' : '0';
    if (c.bondingPolicy !== undefined) params.bonding_policy = String(c.bondingPolicy);
    if (c.aqrLinkSpeed !== undefined) params.aqr_link_speed = String(c.aqrLinkSpeed);
    await this.applyApp(params);
    // Switch control writes always need a reboot — caller should rebootMesh() afterward.
  }

  // ============================================================
  // Settings Backup / Restore
  // ============================================================

  /** Download a binary settings backup. Returns the raw bytes. */
  async downloadSettingsBackup(): Promise<Buffer> {
    if (!await this.ensureAuth()) {
      throw new AsusError('Not authenticated', 'AUTH_FAILED');
    }
    // The router exposes a CGI that produces a binary CFG file.
    const { stdout } = await exec('curl', [
      '-sk',
      '-H', `Cookie: ${this.sessionCookie}`,
      '-H', `user-agent: ${USER_AGENT}`,
      `${this.baseUrl}/Settings_${this.config.host}.CFG`,
    ], { timeout: 30_000, encoding: 'buffer' });
    return Buffer.from(stdout as unknown as Buffer);
  }

  /** Factory reset the router (master). Reboots into defaults. */
  async factoryReset(): Promise<void> {
    await this.applyApp({ action_mode: 'reset_default' });
    this.sessionCookie = '';
    this.cache.clear();
  }

  /** Clear all cached responses. */
  clearCache(): void {
    this.cache.clear();
  }

  /** Check if currently in cooldown. */
  get inCooldown(): boolean {
    return Date.now() < this.cooldownUntil;
  }

  /** Update connection config. Clears auth state. */
  updateConfig(config: Partial<AsusConnectionConfig>): void {
    Object.assign(this.config, config);
    this.sessionCookie = '';
    this.tokenTime = 0;
    this.cache.clear();
  }
}

export class AsusError extends Error {
  constructor(message: string, public code: string) {
    super(message);
    this.name = 'AsusError';
  }
}

// ============================================================
// Helpers
// ============================================================

/**
 * Parse the first matching Set-Cookie header from a curl -i response.
 * Returns the full "name=value" pair (no attributes), or '' if not found.
 */
function parseSetCookie(rawResponse: string, nameRegex: RegExp): string {
  const lines = rawResponse.split(/\r?\n/);
  for (const line of lines) {
    const m = line.match(/^Set-Cookie:\s*([^=;]+)=([^;]*)/i);
    if (m && nameRegex.test(m[1].trim())) {
      return `${m[1].trim()}=${m[2].trim()}`;
    }
  }
  return '';
}

/**
 * Detect a response that's actually the login page (i.e. session expired).
 * ASUS bounces unauthenticated requests to /Main_Login.asp via a tiny HTML
 * redirect; the marker string appears in both meta-refresh and JS redirects.
 */
function looksLikeLoginRedirect(body: string): boolean {
  if (!body) return false;
  // Short, specific marker — Main_Login.asp also appears as a literal in some
  // legitimate JSON responses, so require it to be in the first 1KB and not
  // surrounded by JSON quotes.
  const head = body.slice(0, 1024);
  return /Main_Login\.asp/.test(head) && !/"[^"]*Main_Login\.asp/.test(head);
}
