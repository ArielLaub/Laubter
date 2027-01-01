<script lang="ts">
  import { onMount } from 'svelte';
  import { subscribe } from '#lib/stores/websocket.ts';
  import { api } from '#lib/api/client.ts';
  import { Router, Wifi, Cable, ChevronRight, X, Activity, Settings, Power, Link, Cpu, Thermometer, HardDrive, Eye, EyeOff, Plus, Search, Radio } from '@lucide/svelte';

  // --- Raw ASUS types ---
  interface RawNode {
    alias: string; model_name: string; ui_model_name: string; ip: string; mac: string;
    online: string; re_path: string; level: string; band_num: string; fwver: string; product_id: string;
    ap2g: string; ap5g: string; ap5g1: string; ap6g: string; apdwb: string;
    pap2g: string; pap5g: string; pap6g: string;
    rssi2g: string; rssi5g: string; rssi6g: string;
    pap5g_ssid: string; ap2g_ssid: string; ap5g_ssid: string; ap5g1_ssid: string;
    config: {
      // central_led.bc_ledLv is a brightness level (0=off, 3=full).
      // Master node LED isn't reflected here — it's in nvram (led_val).
      central_led?: { bc_ledLv?: string };
      // prefer_ap is the per-node preferred wireless uplink target.
      // amas_wlc_target_bssid is the global preferred BSSID (with leading '<').
      prefer_ap?: { amas_wlc_target_bssid?: string; [k: string]: string | undefined };
      // wireless block: per-radio enabled flags etc.
      wireless?: Record<string, string>;
      misc?: { cfg_alias?: string };
    };
    wired_port: Record<string, unknown>;
    [key: string]: unknown;
  }

  interface TopoEntry { ip: string; rssi: string; }
  type TopoData = Record<string, Record<string, Record<string, TopoEntry>>>;

  // --- Processed types ---
  interface MeshNode {
    mac: string; alias: string; model: string; ip: string; online: boolean; isMain: boolean;
    firmware: string; productId: string; bandCount: number;
    radios: { band: string; clientCount: number; ssid: string }[];
    backhaulType: 'wired' | 'wireless' | 'unknown';
    backhaulBand?: string; backhaulRssi?: number; backhaulSsid?: string;
    linkRate?: string; connectionQuality?: string;
    parentMac?: string; parentName?: string; children: string[];
    config?: { ledEnabled?: boolean; backhaulPriority?: string };
    level: number;
  }

  interface MeshClient {
    mac: string; name: string; ip: string; band?: string; signal?: number;
    txRate?: number; rxRate?: number;
    connectedTo: string; connectedToName: string; isWireless: boolean;
  }

  let nodes = $state<MeshNode[]>([]);
  let clients = $state<MeshClient[]>([]);
  let ssid = $state('');
  let dhcpNames = $state(new Map<string, string>());
  let selectedNode = $state<MeshNode | null>(null);
  let panelTab = $state<'clients' | 'network' | 'management'>('clients');
  let bindLoading = $state(false);
  let bindProgress = $state(0);
  let bindMessage = $state('');

  // Bind modal
  let bindModalClient = $state<MeshClient | null>(null);
  let bindTargetMac = $state('');

  function openBindModal(client: MeshClient) {
    bindModalClient = client;
    bindTargetMac = '';
  }

  async function confirmBind() {
    if (!bindModalClient || !bindTargetMac) return;
    const client = bindModalClient;
    bindModalClient = null;
    await bindClient(client.mac, bindTargetMac);
  }

  function formatLinkRate(rate?: number): string {
    if (!rate || rate <= 0) return '';
    if (rate >= 1000) return (rate / 1000).toFixed(1) + ' Gbps';
    return rate + ' Mbps';
  }

  // Top-level mesh tabs.
  // 'settings' is a catch-all for ASUS Administration (System, Firmware,
  // WiFi-Pro, MAC filter, Smart Connect, Switch Control, Backup). Implemented
  // as a child component so this file doesn't balloon further.
  type MeshTab = 'topology' | 'wifi' | 'guest' | 'radios' | 'addnode' | 'settings';
  let meshTab = $state<MeshTab>('topology');

  import MeshSettings from '#lib/components/MeshSettings.svelte';

  // WiFi config state
  interface WifiBand { bandIndex: number; band: string; ssid: string; password: string; authMode: string; crypto: string; hidden: boolean; mfp: string; enabled: boolean; }
  let wifiConfig = $state<WifiBand[]>([]);
  let wifiLoading = $state(false);
  let wifiDirty = $state(false);
  // Per-band "applying" so saving one band doesn't disable the others' buttons.
  // try/finally guarantees the spinner clears even when the save throws (e.g.
  // restart_wireless rotates httpd and the response comes back as an error).
  let wifiApplying = $state<Record<number, boolean>>({});
  let showPasswords = $state<Record<number, boolean>>({});

  async function loadWifi() {
    wifiLoading = true;
    wifiConfig = await api<WifiBand[]>('/api/mesh/wifi').catch(() => []);
    wifiDirty = false;
    wifiLoading = false;
  }

  async function saveWifi(bandIndex: number) {
    const band = wifiConfig.find(b => b.bandIndex === bandIndex);
    if (!band) return;
    wifiApplying[bandIndex] = true;
    try {
      await api(`/api/mesh/wifi/${bandIndex}`, { method: 'PUT', body: JSON.stringify(band) });
      wifiDirty = false;
    } catch (e) {
      alert(`Failed to save ${band.band} WiFi: ${e instanceof Error ? e.message : e}`);
    } finally {
      wifiApplying[bandIndex] = false;
    }
  }

  // Guest network state
  interface GuestNet { bandIndex: number; band: string; guestId: number; enabled: boolean; ssid: string; password: string; authMode: string; isolation: boolean; lanAccess: boolean; bwLimitEnabled: boolean; bwLimitDown: number; bwLimitUp: number; expire: number; maxClients: number; hidden: boolean; }
  let guestConfig = $state<GuestNet[]>([]);
  let guestLoading = $state(false);
  // Per-(band,guestId) applying state, keyed as `${band}-${guestId}`.
  let guestApplying = $state<Record<string, boolean>>({});

  async function loadGuest() {
    guestLoading = true;
    guestConfig = await api<GuestNet[]>('/api/mesh/guest').catch(() => []);
    guestLoading = false;
  }

  async function saveGuest(bandIndex: number, guestId: number) {
    const g = guestConfig.find(n => n.bandIndex === bandIndex && n.guestId === guestId);
    if (!g) return;
    const key = `${bandIndex}-${guestId}`;
    guestApplying[key] = true;
    try {
      await api(`/api/mesh/guest/${bandIndex}/${guestId}`, { method: 'PUT', body: JSON.stringify(g) });
    } catch (e) {
      alert(`Failed to save guest network: ${e instanceof Error ? e.message : e}`);
    } finally {
      guestApplying[key] = false;
    }
  }

  // Radio config state
  interface RadioBand { bandIndex: number; band: string; enabled: boolean; channel: number; bandwidth: string; countryCode: string; }
  let radioConfig = $state<RadioBand[]>([]);
  let radioLoading = $state(false);
  let radioApplying = $state<Record<number, boolean>>({});

  async function loadRadio() {
    radioLoading = true;
    radioConfig = await api<RadioBand[]>('/api/mesh/radio').catch(() => []);
    radioLoading = false;
  }

  async function saveRadio(bandIndex: number) {
    const r = radioConfig.find(b => b.bandIndex === bandIndex);
    if (!r) return;
    radioApplying[bandIndex] = true;
    try {
      await api(`/api/mesh/radio/${bandIndex}`, { method: 'PUT', body: JSON.stringify(r) });
    } catch (e) {
      alert(`Failed to save ${r.band} radio: ${e instanceof Error ? e.message : e}`);
    } finally {
      radioApplying[bandIndex] = false;
    }
  }

  // Onboarding state
  interface DiscoveredNode { mac: string; model: string; ip?: string; fwVer?: string; signal?: number; }
  let discoveredNodes = $state<DiscoveredNode[]>([]);
  let scanning = $state(false);
  let adding = $state('');

  async function scanNodes() {
    scanning = true;
    discoveredNodes = await api<DiscoveredNode[]>('/api/mesh/onboarding').catch(() => []);
    scanning = false;
  }

  async function addMeshNode(mac: string) {
    adding = mac;
    await api('/api/mesh/onboarding', { method: 'POST', body: JSON.stringify({ mac }) });
    adding = '';
  }

  // Signal strength bars helper
  function signalBars(rssi?: number): number {
    if (!rssi || rssi === 0) return 0;
    const r = Math.abs(rssi);
    if (r <= 50) return 4;
    if (r <= 60) return 3;
    if (r <= 70) return 2;
    if (r <= 80) return 1;
    return 0;
  }

  function signalColor(rssi?: number): string {
    const bars = signalBars(rssi);
    if (bars >= 3) return 'var(--color-success)';
    if (bars === 2) return '#f59e0b';
    if (bars === 1) return 'var(--color-danger)';
    return 'var(--color-surface-600)';
  }

  // Connection settings
  let showConfig = $state(false);
  let configForm = $state({ host: '', port: '8443', proto: 'https', username: 'admin', password: '' });
  let configTesting = $state(false);
  let configTestResult = $state<{ ok: boolean; error?: string } | null>(null);
  let configSaving = $state(false);

  const meshStream = subscribe<{ nodes: { get_cfg_clientlist: RawNode[] }; clients?: { get_clientlist: Record<string, any> }; topology: { get_allclientlist: TopoData } }>('mesh:topology');

  // Node stats (CPU, temp, ports)
  interface NodeStatsData {
    mac: string;
    temperature?: { cpu?: number; '2G'?: number; '5G'?: number; '5G2'?: number; '6G'?: number };
    system?: { cpu: { total: number; used: number }; memory: { total: number; free: number; used: number } };
    ports?: { type: string; id: number; state: boolean; speed: string; maxSpeed?: string }[];
  }
  const nodeStatsStream = subscribe<NodeStatsData[]>('mesh:node-stats');
  let nodeStatsMap = $state(new Map<string, NodeStatsData>());

  $effect(() => {
    const stats = $nodeStatsStream;
    if (stats && Array.isArray(stats)) {
      const map = new Map<string, NodeStatsData>();
      for (const s of stats) map.set(s.mac.toLowerCase(), s);
      nodeStatsMap = map;
    }
  });

  function getNodeStats(mac: string): NodeStatsData | undefined {
    return nodeStatsMap.get(mac.toLowerCase());
  }

  function cpuPercent(stats?: NodeStatsData): number {
    if (!stats?.system?.cpu) return 0;
    const { total, used } = stats.system.cpu;
    return total > 0 ? Math.round((used / total) * 100) : 0;
  }

  function memPercent(stats?: NodeStatsData): number {
    if (!stats?.system?.memory) return 0;
    const { total, used } = stats.system.memory;
    return total > 0 ? Math.round((used / total) * 100) : 0;
  }

  function portSpeedColor(speed: string, maxSpeed?: string): string {
    // Use maxSpeed for the port "class" color (2.5G port = blue, 1G port = yellow)
    const s = maxSpeed ?? speed;
    if (s === '2.5G' || s === '5G' || s === '10G') return 'var(--color-accent)';
    if (s === '1G') return '#f59e0b';
    if (s === '100M') return 'var(--color-text-muted)';
    return 'var(--color-surface-600)';
  }

  let lastMeshTs = 0;
  $effect(() => {
    const stream = $meshStream;
    if (stream?.nodes?.get_cfg_clientlist) {
      const ts = Date.now();
      if (ts - lastMeshTs < 1000) return; // debounce
      lastMeshTs = ts;
      const result = processTopology(stream.nodes.get_cfg_clientlist, stream.topology?.get_allclientlist ?? {}, stream.clients?.get_clientlist);
      // Preserve existing rates + DHCP names from previous data
      const prevMap = new Map(clients.map(c => [c.mac, c]));
      for (const c of result.clients) {
        const prev = prevMap.get(c.mac);
        if (prev) {
          if (!c.txRate && prev.txRate) c.txRate = prev.txRate;
          if (!c.rxRate && prev.rxRate) c.rxRate = prev.rxRate;
        }
        const name = dhcpNames.get(c.mac) || dhcpNames.get(c.ip);
        if (name) c.name = name;
      }
      nodes = result.nodes;
      clients = result.clients;
    }
  });

  // --- Data transformation (ported from v1 asus.ts) ---
  function processTopology(raw: RawNode[], topo: TopoData, clientList?: Record<string, any>): { nodes: MeshNode[]; clients: MeshClient[] } {
    // Build radio→node lookup
    const radioToNode = new Map<string, string>();
    const nodeAlias = new Map<string, string>();
    for (const n of raw) {
      const mac = n.mac.toLowerCase();
      nodeAlias.set(mac, n.alias || n.ui_model_name);
      for (const r of [n.ap2g, n.ap5g, n.ap5g1, n.ap6g, n.apdwb, n.mac]) {
        if (r) radioToNode.set(r.toLowerCase(), mac);
      }
    }

    // Process nodes
    const processed: MeshNode[] = raw.map(n => {
      const mac = n.mac.toLowerCase();
      const rp = parseInt(n.re_path) || 0;
      const isMain = rp === 0 && !n.pap2g && !n.pap5g && !n.pap6g;
      const bhType = rp === 0 ? 'unknown' as const : rp === 1 ? 'wired' as const : 'wireless' as const;

      // Radios with client counts
      const nodeTopo = topo[n.mac] || {};
      const radios: MeshNode['radios'] = [];
      const addRadio = (band: string, rmac: string, ssidVal: string) => {
        if (!rmac) return;
        const bandClients = nodeTopo[band] || {};
        radios.push({ band, clientCount: Object.keys(bandClients).length, ssid: ssidVal || '' });
      };
      addRadio('2G', n.ap2g, n.ap2g_ssid);
      addRadio('5G', n.ap5g, n.ap5g_ssid);
      if (n.ap5g1) addRadio('5G1', n.ap5g1, n.ap5g1_ssid);
      if (n.ap6g) addRadio('6G', n.ap6g, '');

      // Parent resolution
      let parentMac: string | undefined;
      let backhaulRssi: number | undefined;
      let backhaulSsid: string | undefined;
      let backhaulBand: string | undefined;
      if (bhType === 'wireless') {
        if (n.pap5g) { parentMac = radioToNode.get(n.pap5g.toLowerCase()); backhaulRssi = parseInt(n.rssi5g) || undefined; backhaulSsid = n.pap5g_ssid; backhaulBand = rp === 8 ? '5G1' : '5G'; }
        else if (n.pap2g) { parentMac = radioToNode.get(n.pap2g.toLowerCase()); backhaulRssi = parseInt(n.rssi2g) || undefined; backhaulBand = '2G'; }
        else if (n.pap6g) { parentMac = radioToNode.get(n.pap6g.toLowerCase()); backhaulRssi = parseInt(n.rssi6g) || undefined; backhaulBand = '6G'; }
      }

      const linkRate = (() => {
        const wp = n.wired_port as Record<string, unknown>;
        const wan = wp?.wan_port as Record<string, { link_rate?: string }> | undefined;
        if (wan) { const r = Object.values(wan)[0]?.link_rate; if (r === 'Q') return '2.5G'; if (r === 'G') return '1G'; if (r === 'M') return '100M'; }
        return undefined;
      })();

      const quality = backhaulRssi ? (backhaulRssi >= -50 ? 'good' : backhaulRssi >= -65 ? 'ok' : backhaulRssi >= -75 ? 'weak' : 'poor') : undefined;

      return {
        mac, alias: n.alias || n.ui_model_name, model: n.ui_model_name, ip: n.ip,
        online: n.online === '1', isMain, firmware: n.fwver, productId: n.product_id,
        bandCount: parseInt(n.band_num) || 0, radios, backhaulType: bhType,
        backhaulBand, backhaulRssi, backhaulSsid, linkRate, connectionQuality: quality,
        parentMac, parentName: parentMac ? nodeAlias.get(parentMac) : undefined,
        children: [], level: 0,
        config: {
          // Mesh-node LED is a brightness level (0=off, 3=full) under central_led.bc_ledLv.
          // For the master, LED state isn't reflected in node.config — it lives in nvram (led_val).
          ledEnabled: n.config?.central_led?.bc_ledLv != null
            ? parseInt(n.config.central_led.bc_ledLv as string) > 0
            : true,
          // Backhaul priority is a *global* mesh setting (amas_eap_bhmode), not per-node.
          // Show the per-node uplink preference instead, if set.
          backhaulPriority: n.config?.prefer_ap?.amas_wlc_target_bssid ? 'preferred' : 'auto'
        }
      };
    });

    // Build tree
    const nodeMap = new Map(processed.map(n => [n.mac, n]));
    const mainNode = processed.find(n => n.isMain);
    for (const n of processed) {
      if (n.isMain) continue;
      if (!n.parentMac && mainNode) { n.parentMac = mainNode.mac; n.parentName = mainNode.alias; }
      const parent = nodeMap.get(n.parentMac!);
      if (parent) parent.children.push(n.mac);
    }
    // BFS levels
    if (mainNode) {
      const queue = [mainNode.mac];
      const visited = new Set([mainNode.mac]);
      while (queue.length) {
        const cur = queue.shift()!;
        const node = nodeMap.get(cur)!;
        for (const childMac of node.children) {
          if (visited.has(childMac)) continue;
          visited.add(childMac);
          const child = nodeMap.get(childMac);
          if (child) { child.level = node.level + 1; queue.push(childMac); }
        }
      }
    }

    // Build client list from topology
    const meshClients: MeshClient[] = [];
    const nodeStaMacs = new Set(raw.flatMap(n => [n.mac, n.ap2g, n.ap5g, n.ap5g1, n.ap6g, n.apdwb].filter(Boolean).map(m => m.toLowerCase())));
    for (const [nodeMac, bands] of Object.entries(topo)) {
      for (const [band, cls] of Object.entries(bands)) {
        if (band === 'wired_mac') continue;
        for (const [clientMac, info] of Object.entries(cls)) {
          const cm = clientMac.toLowerCase();
          if (nodeStaMacs.has(cm)) continue;
          meshClients.push({
            mac: cm, name: clientMac, ip: info.ip || '', band, signal: parseInt(info.rssi) || undefined,
            connectedTo: nodeMac.toLowerCase(), connectedToName: nodeAlias.get(nodeMac.toLowerCase()) || nodeMac,
            isWireless: true
          });
        }
      }
    }

    // Merge curTx/curRx from get_clientlist() if available
    if (clientList) {
      for (const c of meshClients) {
        const raw = clientList[c.mac] || clientList[c.mac.toUpperCase()];
        if (raw) {
          c.txRate = parseInt(raw.curTx) || undefined;
          c.rxRate = parseInt(raw.curRx) || undefined;
          if (raw.name && c.name === c.mac) c.name = raw.name;
        }
      }
    }

    return { nodes: processed, clients: meshClients };
  }

  // --- Helpers ---
  function getChildren(parentMac: string): MeshNode[] {
    return nodes.filter(n => n.parentMac === parentMac && !n.isMain).sort((a, b) => a.alias.localeCompare(b.alias));
  }

  function clientsForNode(mac: string): number {
    return clients.filter(c => c.connectedTo === mac).length;
  }

  function clientsOfNode(mac: string): MeshClient[] {
    return clients.filter(c => c.connectedTo === mac);
  }

  function qualityColor(q?: string): string {
    return q === 'good' ? 'var(--color-success)' : q === 'ok' ? 'var(--color-accent)' : q === 'weak' ? '#f59e0b' : q === 'poor' ? 'var(--color-danger)' : 'var(--color-text-muted)';
  }

  function qualityLabel(q?: string): string {
    return q === 'good' ? 'Good' : q === 'ok' ? 'OK' : q === 'weak' ? 'Weak' : q === 'poor' ? 'Poor' : '';
  }

  function linkColor(n: MeshNode): string {
    if (n.backhaulType === 'wireless') return qualityColor(n.connectionQuality);
    return 'var(--color-success)';
  }

  // --- Config management ---
  let configured = $state(true); // assume configured until proven otherwise

  async function loadConfig() {
    try {
      const cfg = await api<{ host: string; inCooldown: boolean }>('/api/mesh/config');
      if (cfg.host) {
        // Parse URL to get parts
        try {
          const url = new URL(cfg.host);
          configForm.host = url.hostname;
          configForm.port = url.port || '8443';
          configForm.proto = url.protocol.replace(':', '') as 'https' | 'http';
        } catch {
          configForm.host = cfg.host;
        }
        configured = true;
      } else {
        configured = false;
        showConfig = true;
      }
    } catch {
      configured = false;
      showConfig = true;
    }
  }

  async function testConfig() {
    configTesting = true;
    configTestResult = null;
    try {
      configTestResult = await api<{ ok: boolean; error?: string }>('/api/mesh/test', { method: 'POST' });
    } catch (e) {
      configTestResult = { ok: false, error: String(e) };
    }
    configTesting = false;
  }

  async function saveConfig() {
    configSaving = true;
    try {
      // Save via UCI (the mesh plugin reads from laubter.mesh.*)
      await api('/api/mesh/configure', { method: 'POST', body: JSON.stringify({
        host: configForm.host, port: configForm.port, proto: configForm.proto,
        username: configForm.username, password: configForm.password
      })});
      showConfig = false;
      configured = true;
      // Reload topology
      location.reload();
    } catch (e) {
      alert(`Save failed: ${e}`);
    }
    configSaving = false;
  }

  function linkLabel(n: MeshNode): string {
    if (n.backhaulType === 'wireless') {
      const parts: string[] = [];
      if (n.backhaulBand) parts.push(n.backhaulBand);
      if (n.backhaulRssi) parts.push(`${n.backhaulRssi} dBm`);
      return parts.join(' ') || 'Wireless';
    }
    return n.linkRate || 'Wired';
  }

  function bandColor(band: string): string {
    if (band === '5G' || band === '5G1') return 'var(--color-success)';
    if (band === '6G') return '#a354e3';
    return 'var(--color-accent)';
  }

  async function bindClient(clientMac: string, targetMac: string) {
    bindLoading = true; bindProgress = 0; bindMessage = 'Applying binding...';
    try {
      await api('/api/mesh/bind', { method: 'POST', body: JSON.stringify({ client_mac: clientMac, target_mac: targetMac }) });
      for (let i = 1; i <= 12; i++) {
        await new Promise(r => setTimeout(r, 1000));
        bindProgress = Math.round((i / 12) * 100);
        if (i === 3) bindMessage = 'Waiting for mesh sync...';
        if (i === 8) bindMessage = 'Refreshing topology...';
      }
      bindMessage = 'Done!';
      await new Promise(r => setTimeout(r, 500));
    } catch (e) { bindMessage = `Error: ${e}`; await new Promise(r => setTimeout(r, 2000)); }
    bindLoading = false;
  }

  const mainNode = $derived(nodes.find(n => n.isMain));
  const onlineCount = $derived(nodes.filter(n => n.online).length);
  const totalClients = $derived(clients.length);

  function resolveClientNames() {
    // Apply DHCP hostnames to mesh clients
    for (const c of clients) {
      const name = dhcpNames.get(c.mac) || dhcpNames.get(c.ip);
      if (name) c.name = name;
    }
    clients = [...clients]; // trigger reactivity
  }

  onMount(async () => {
    await loadConfig();
    const [data, leases, staticHosts] = await Promise.all([
      api<{ nodes: { get_cfg_clientlist: RawNode[] }; clients: any; topology: { get_allclientlist: TopoData }; info: Record<string, string> }>('/api/mesh/topology').catch(() => null),
      api<{ mac: string; ip: string; hostname: string }[]>('/api/dhcp/leases').catch(() => []),
      api<Record<string, string | string[]>[]>('/api/dhcp/hosts').catch(() => [])
    ]);

    // Build DHCP name lookup from both active leases and static hosts
    const nameMap = new Map<string, string>();
    for (const h of staticHosts) {
      const name = h.name as string;
      if (!name) continue;
      const mac = Array.isArray(h.mac) ? h.mac[0] : h.mac as string;
      if (mac) nameMap.set(mac.toLowerCase(), name);
      if (h.ip) nameMap.set(h.ip as string, name);
    }
    for (const l of leases) {
      if (l.hostname) {
        nameMap.set(l.mac?.toLowerCase(), l.hostname);
        nameMap.set(l.ip, l.hostname);
      }
    }
    dhcpNames = nameMap;

    if (data?.nodes?.get_cfg_clientlist) {
      const result = processTopology(data.nodes.get_cfg_clientlist, data.topology?.get_allclientlist ?? {}, data.clients?.get_clientlist);
      nodes = result.nodes; clients = result.clients;
      ssid = data.info?.wl0_ssid ?? '';
      resolveClientNames();
      // Select main node by default
      if (!selectedNode && nodes.length > 0) {
        selectedNode = nodes.find(n => n.isMain) ?? nodes[0];
      }
    }
  });
</script>

<div class="page-enter space-y-6">
  <!-- Header -->
  <div class="flex items-center justify-between">
    <div>
      <h1 class="text-2xl font-semibold text-[var(--color-text-primary)]">{ssid || 'AiMesh'}</h1>
      <p class="text-sm text-[var(--color-text-muted)]">ASUS AiMesh &middot; {nodes.length} nodes &middot; {onlineCount} online &middot; {totalClients} clients</p>
    </div>
    <button class="p-2 rounded-xl text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface-700)] transition-colors" title="Connection Settings"
      onclick={() => { showConfig = !showConfig; loadConfig(); }}>
      <Settings size={18} />
    </button>
  </div>

  <!-- Mesh tabs -->
  <div class="flex gap-1 p-1 rounded-xl bg-[var(--color-surface-800)] border border-[var(--color-border)] overflow-x-auto">
    {#each [
      { id: 'topology', label: 'Topology' },
      { id: 'wifi', label: 'WiFi' },
      { id: 'guest', label: 'Guest Networks' },
      { id: 'radios', label: 'Radios' },
      { id: 'addnode', label: 'Add Node' },
      { id: 'settings', label: 'Settings' },
    ] as tab}
      <button class="px-4 py-1.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap
        {meshTab === tab.id ? 'bg-[var(--color-accent)]/12 text-[var(--color-accent-light)]' : 'text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]'}"
        onclick={() => {
          meshTab = tab.id as MeshTab;
          if (tab.id === 'wifi' && wifiConfig.length === 0) loadWifi();
          if (tab.id === 'guest' && guestConfig.length === 0) loadGuest();
          if (tab.id === 'radios' && radioConfig.length === 0) loadRadio();
        }}>
        {tab.label}
      </button>
    {/each}
  </div>

  {#if meshTab === 'topology'}
  <!-- Connection config panel -->
  {#if showConfig}
    <div class="card p-5">
      <h2 class="text-sm font-semibold text-[var(--color-text-primary)] mb-4">ASUS AiMesh Connection</h2>
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        <div>
          <label class="block text-[12px] text-[var(--color-text-muted)] mb-1.5">Host IP</label>
          <input class="w-full px-3 py-2 bg-[var(--color-surface-700)] border border-[var(--color-border)] rounded-lg text-sm text-[var(--color-text-primary)] outline-none focus:border-[var(--color-accent)] font-mono" bind:value={configForm.host} placeholder="192.168.50.2" />
        </div>
        <div>
          <label class="block text-[12px] text-[var(--color-text-muted)] mb-1.5">Port</label>
          <input class="w-full px-3 py-2 bg-[var(--color-surface-700)] border border-[var(--color-border)] rounded-lg text-sm text-[var(--color-text-primary)] outline-none focus:border-[var(--color-accent)] font-mono" bind:value={configForm.port} placeholder="8443" />
        </div>
        <div>
          <label class="block text-[12px] text-[var(--color-text-muted)] mb-1.5">Protocol</label>
          <select class="w-full px-3 py-2 bg-[var(--color-surface-700)] border border-[var(--color-border)] rounded-lg text-sm text-[var(--color-text-primary)] outline-none" bind:value={configForm.proto}>
            <option value="https">HTTPS</option>
            <option value="http">HTTP</option>
          </select>
        </div>
        <div>
          <label class="block text-[12px] text-[var(--color-text-muted)] mb-1.5">Username</label>
          <input class="w-full px-3 py-2 bg-[var(--color-surface-700)] border border-[var(--color-border)] rounded-lg text-sm text-[var(--color-text-primary)] outline-none focus:border-[var(--color-accent)]" bind:value={configForm.username} placeholder="admin" />
        </div>
        <div>
          <label class="block text-[12px] text-[var(--color-text-muted)] mb-1.5">Password</label>
          <input type="password" class="w-full px-3 py-2 bg-[var(--color-surface-700)] border border-[var(--color-border)] rounded-lg text-sm text-[var(--color-text-primary)] outline-none focus:border-[var(--color-accent)]" bind:value={configForm.password} placeholder="Enter password" />
        </div>
      </div>

      {#if configTestResult}
        <div class="mt-3 text-xs px-3 py-2 rounded-lg {configTestResult.ok ? 'bg-[rgba(34,197,94,0.1)] text-[var(--color-success)]' : 'bg-[rgba(239,68,68,0.1)] text-[var(--color-danger)]'}">
          {configTestResult.ok ? 'Connection successful!' : `Failed: ${configTestResult.error}`}
        </div>
      {/if}

      <div class="flex gap-2 mt-4">
        <button class="px-3 py-1.5 rounded-lg text-sm font-medium bg-[var(--color-surface-600)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-500)] transition-colors"
          onclick={testConfig} disabled={configTesting}>{configTesting ? 'Testing...' : 'Test Connection'}</button>
        <button class="px-3 py-1.5 rounded-lg text-sm font-medium bg-[var(--color-accent)] text-white hover:bg-[var(--color-accent-light)] transition-colors"
          onclick={saveConfig} disabled={configSaving}>{configSaving ? 'Saving...' : 'Save'}</button>
        <button class="px-3 py-1.5 rounded-lg text-sm font-medium text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] transition-colors"
          onclick={() => showConfig = false}>Cancel</button>
      </div>
    </div>
  {/if}

  <!-- Topology + Detail split -->
  {#if !configured && nodes.length === 0}
    <div class="card p-8 text-center">
      <Settings size={48} strokeWidth={1} class="mx-auto mb-4 text-[var(--color-accent)] opacity-60" />
      <h2 class="text-lg font-semibold text-[var(--color-text-primary)] mb-2">Configure ASUS AiMesh</h2>
      <p class="text-sm text-[var(--color-text-muted)] mb-4">Connect to your ASUS router to view mesh topology, manage clients, and bind devices.</p>
      <button class="px-4 py-2 rounded-lg text-sm font-medium bg-[var(--color-accent)] text-white hover:bg-[var(--color-accent-light)] transition-colors"
        onclick={() => { showConfig = true; loadConfig(); }}>
        Set Up Connection
      </button>
    </div>
  {:else if nodes.length === 0}
    <div class="text-center py-16 text-[var(--color-text-muted)]">
      <Wifi size={48} strokeWidth={1} class="mx-auto mb-4 opacity-30" />
      <p>No mesh nodes detected. Check connection settings.</p>
    </div>
  {:else if mainNode}
    <div class="flex flex-col lg:flex-row gap-6">
      <!-- Left: Topology tree -->
      <div class="flex-1 min-w-0">

        {#snippet nodeCard(node: MeshNode, isMain: boolean)}
          {@const count = clientsForNode(node.mac)}
          {@const nodeGradientColor = isMain ? 'var(--color-accent)' : node.backhaulType === 'wired' ? 'var(--color-success)' : linkColor(node)}
          {@const isSelected = selectedNode?.mac === node.mac}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div class="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 p-3 rounded-xl border transition-all cursor-pointer card-hover"
            style="background: linear-gradient(135deg, var(--color-surface-800) 60%, color-mix(in srgb, {nodeGradientColor} 8%, transparent)); border-color: {isSelected ? nodeGradientColor : 'var(--color-border)'}; {isSelected ? `box-shadow: 0 0 16px color-mix(in srgb, ${nodeGradientColor} 15%, transparent)` : ''}"
            onclick={() => { selectedNode = node; panelTab = 'clients'; }}>
            <div class="flex items-center gap-3 min-w-0">
              <div class="w-10 h-10 rounded-lg flex items-center justify-center flex-shrink-0
                {node.online ? 'bg-[var(--color-accent-muted)] text-[var(--color-accent-light)]' : 'bg-[var(--color-surface-600)] text-[var(--color-text-muted)]'}">
                <Router size={isMain ? 22 : 18} strokeWidth={1.5} />
              </div>
              <div class="min-w-0">
                <div class="font-semibold text-[var(--color-text-primary)] flex items-center gap-2 flex-wrap">
                  {node.alias}
                  {#if isMain}<span class="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-[var(--color-accent-muted)] text-[var(--color-accent-light)]">Primary</span>{/if}
                  {#if node.connectionQuality && node.backhaulType === 'wireless'}
                    <span class="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded" style="background: color-mix(in srgb, {qualityColor(node.connectionQuality)} 15%, transparent); color: {qualityColor(node.connectionQuality)}">{qualityLabel(node.connectionQuality)}</span>
                  {/if}
                </div>
                <div class="text-[11px] text-[var(--color-text-muted)] truncate">{node.model} &middot; <span class="font-mono">{node.ip}</span></div>
              </div>
            </div>
            <div class="flex items-center gap-1.5 flex-wrap sm:ml-auto sm:justify-end pl-13 sm:pl-0">
              <span class="text-[11px] text-[var(--color-text-muted)]"><Wifi size={11} class="inline" /> {count}</span>
              <span class="text-[10px] text-[var(--color-text-muted)] px-1.5 py-0.5 rounded-full bg-[var(--color-surface-700)]">{node.radios.map(r => r.band).join(' + ')}</span>
              {#if !isMain}
                <span class="text-[10px] font-bold font-mono flex items-center gap-1" style="color: {linkColor(node)}">
                  {#if node.backhaulType === 'wireless'}<Wifi size={10} />{:else}<Cable size={10} />{/if}
                  {linkLabel(node)}
                </span>
              {/if}
              <ChevronRight size={14} class="text-[var(--color-text-muted)] hidden sm:block" />
            </div>
          </div>
        {/snippet}

        {#snippet nodeTree(parentMac: string)}
          {#each getChildren(parentMac) as node, i (node.mac)}
            {@const isLast = i === getChildren(parentMac).length - 1}
            <div class="relative pl-9 pt-2">
              <!-- Vertical trunk -->
              <div class="absolute left-0 top-0 w-[3px] rounded-sm" style="background: {linkColor(node)}; box-shadow: 0 0 6px {linkColor(node)}40; {isLast ? `height: calc(50% + 6px)` : 'bottom: 0'}"
                class:bottom-0={!isLast}></div>
              <!-- Horizontal connector on node -->
              <div class="node-connector" style="--lc: {linkColor(node)}">
                {@render nodeCard(node, false)}
              </div>
              {#if node.children.length > 0}
                <div class="ml-8">
                  {@render nodeTree(node.mac)}
                </div>
              {/if}
            </div>
          {/each}
        {/snippet}

        {@render nodeCard(mainNode, true)}
        <div class="ml-8">
          {@render nodeTree(mainNode.mac)}
        </div>
      </div>

      <!-- Right: Detail panel (static, not modal) -->
      <div class="w-full lg:w-[380px] flex-shrink-0">
        {#if selectedNode}
          <div class="card flex flex-col sticky top-4">
    <!-- Header -->
    <div class="flex items-center justify-between px-5 py-4 border-b border-[var(--color-border)]">
      <div>
        <h2 class="text-lg font-semibold text-[var(--color-text-primary)]">{selectedNode.alias}</h2>
        <div class="text-xs text-[var(--color-text-muted)]">{selectedNode.model} &middot; {selectedNode.mac.toLowerCase()}</div>
      </div>
      <button class="p-1 text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] rounded-lg hover:bg-[var(--color-surface-700)]" onclick={() => selectedNode = null}><X size={18} /></button>
    </div>

    <!-- Tabs -->
    <div class="flex border-b border-[var(--color-border)]">
      {#each [
        { id: 'clients', label: 'Clients', icon: Wifi },
        { id: 'network', label: 'Network', icon: Activity },
        ...(!selectedNode.isMain ? [{ id: 'management', label: 'Manage', icon: Settings }] : [])
      ] as tab}
        <button class="flex-1 flex items-center justify-center gap-1.5 py-2.5 text-xs font-medium border-b-2 -mb-px transition-colors
          {panelTab === tab.id ? 'text-[var(--color-accent-light)] border-[var(--color-accent)]' : 'text-[var(--color-text-muted)] border-transparent hover:text-[var(--color-text-primary)]'}"
          onclick={() => panelTab = tab.id as typeof panelTab}>
          <tab.icon size={13} /> {tab.label}
        </button>
      {/each}
    </div>

    <!-- Content -->
    <div class="flex-1 overflow-y-auto p-5 space-y-4">
      {#if panelTab === 'clients'}
        {@const nc = clientsOfNode(selectedNode.mac)}
        <div class="flex items-center justify-between text-xs text-[var(--color-text-muted)] uppercase tracking-wider">
          <span>Client List</span>
          <span>{nc.length} connected</span>
        </div>
        {#if nc.length === 0}
          <div class="py-8 text-center text-[var(--color-text-muted)] text-sm">No clients connected</div>
        {:else}
          <div class="space-y-1">
            {#each nc as client (client.mac)}
              <div class="flex items-center justify-between p-2.5 rounded-lg bg-[var(--color-surface-800)] border border-[var(--color-border)]">
                <div class="min-w-0">
                  <div class="text-sm font-medium text-[var(--color-text-primary)] truncate">{client.name}</div>
                  <div class="text-[10px] text-[var(--color-text-muted)] font-mono">{client.mac.toLowerCase()} &middot; {client.ip || 'no IP'}</div>
                </div>
                <div class="flex items-center gap-2 flex-shrink-0">
                  {#if client.band}
                    <span class="text-[9px] font-semibold px-1.5 py-0.5 rounded-full" style="background: color-mix(in srgb, {bandColor(client.band)} 15%, transparent); color: {bandColor(client.band)}">{client.band}</span>
                  {/if}
                  {#if client.txRate || client.rxRate}
                    <span class="text-[9px] font-mono text-[var(--color-text-muted)]" title="TX {client.txRate ?? 0} / RX {client.rxRate ?? 0} Mbps">{formatLinkRate(Math.max(client.txRate ?? 0, client.rxRate ?? 0))}</span>
                  {/if}
                  {#if client.signal}
                    <span class="flex items-end gap-[2px]" title="{client.signal} dBm">
                      {#each [1, 2, 3, 4] as bar}
                        <span class="w-[3px] rounded-t-sm transition-all" style="height: {bar * 3 + 2}px; background: {signalBars(client.signal) >= bar ? signalColor(client.signal) : 'var(--color-surface-600)'}"></span>
                      {/each}
                    </span>
                  {/if}
                  <button class="p-1 text-[var(--color-text-muted)] hover:text-[var(--color-accent-light)] transition-colors" title="Bind to AP..."
                    onclick={() => openBindModal(client)}>
                    <Link size={12} />
                  </button>
                </div>
              </div>
            {/each}
          </div>
        {/if}

      {:else if panelTab === 'network'}
        <div class="space-y-0">
          {#if !selectedNode.isMain}
            <div class="text-xs text-[var(--color-text-muted)] uppercase tracking-wider mb-2">Uplink</div>
            <div class="flex justify-between py-2.5 border-b border-[var(--color-border)]">
              <span class="text-[13px] text-[var(--color-text-muted)]">Type</span>
              <span class="text-[13px] font-semibold" style="color: {selectedNode.backhaulType === 'wireless' ? qualityColor(selectedNode.connectionQuality) : 'var(--color-accent)'}">
                {selectedNode.backhaulType === 'wireless' ? `Wireless ${selectedNode.backhaulBand || ''}` : `Ethernet ${selectedNode.linkRate || ''}`}
              </span>
            </div>
            {#if selectedNode.parentName}
              <div class="flex justify-between py-2.5 border-b border-[var(--color-border)]">
                <span class="text-[13px] text-[var(--color-text-muted)]">Connected Through</span>
                <span class="text-[13px] text-[var(--color-text-primary)]">{selectedNode.parentName}</span>
              </div>
            {/if}
            {#if selectedNode.backhaulRssi}
              <div class="flex justify-between py-2.5 border-b border-[var(--color-border)]">
                <span class="text-[13px] text-[var(--color-text-muted)]">Backhaul RSSI</span>
                <span class="text-[13px] font-mono" style="color: {qualityColor(selectedNode.connectionQuality)}">{selectedNode.backhaulRssi} dBm ({qualityLabel(selectedNode.connectionQuality)})</span>
              </div>
            {/if}
          {/if}

          <div class="text-xs text-[var(--color-text-muted)] uppercase tracking-wider mt-4 mb-2">Radios</div>
          {#each selectedNode.radios as radio}
            <div class="flex justify-between py-2.5 border-b border-[var(--color-border)]">
              <span class="text-[13px] text-[var(--color-text-muted)] flex items-center gap-2">
                <span class="text-[10px] font-semibold px-1.5 py-0.5 rounded-full" style="background: color-mix(in srgb, {bandColor(radio.band)} 15%, transparent); color: {bandColor(radio.band)}">{radio.band}</span>
                {radio.ssid}
              </span>
              <span class="text-[13px] text-[var(--color-text-primary)]">{radio.clientCount} clients</span>
            </div>
          {/each}

          <!-- Ethernet Ports -->
          {#if getNodeStats(selectedNode.mac)?.ports && (getNodeStats(selectedNode.mac)?.ports?.length ?? 0) > 0}
            <div class="text-xs text-[var(--color-text-muted)] uppercase tracking-wider mt-4 mb-3">Ethernet Ports</div>
            <div class="flex flex-wrap gap-3 mb-3">
              {#each (getNodeStats(selectedNode.mac)?.ports ?? []).filter(p => p.type === 'lan' || p.type === 'wan') as port}
                {@const pColor = portSpeedColor(port.speed, port.maxSpeed)}
                <div class="flex flex-col items-center gap-1.5">
                  <!-- RJ45 socket outline -->
                  <svg width="36" height="44" viewBox="0 0 36 44" fill="none">
                    <!-- Socket body -->
                    <rect x="2" y="8" width="32" height="34" rx="3" stroke={port.state ? pColor : 'var(--color-surface-500)'} stroke-width="1.5" fill={port.state ? `color-mix(in srgb, ${pColor} 8%, transparent)` : 'transparent'} />
                    <!-- Tab/clip on top -->
                    <path d="M10 8V4a2 2 0 012-2h12a2 2 0 012 2v4" stroke={port.state ? pColor : 'var(--color-surface-500)'} stroke-width="1.5" fill="none" />
                    <!-- Contact pins -->
                    {#each [10, 14, 18, 22, 26] as px}
                      <line x1={px} y1="13" x2={px} y2="19" stroke={port.state ? pColor : 'var(--color-surface-600)'} stroke-width="1" opacity={port.state ? 0.6 : 0.2} />
                    {/each}
                    <!-- Speed label inside -->
                    {#if port.state}
                      <text x="18" y="33" text-anchor="middle" fill={pColor} font-size="8" font-weight="700" font-family="var(--font-mono)">{port.speed}</text>
                    {:else}
                      <text x="18" y="33" text-anchor="middle" fill="var(--color-surface-500)" font-size="8">off</text>
                    {/if}
                  </svg>
                  <div class="text-center leading-tight">
                    <div class="text-[9px] font-medium" style="color: {port.state ? pColor : 'var(--color-text-muted)'}">{port.type.toUpperCase()}{port.id}</div>
                    {#if port.maxSpeed}
                      <div class="text-[8px] text-[var(--color-text-muted)]">{port.maxSpeed} port</div>
                    {/if}
                  </div>
                </div>
              {/each}
            </div>
            <div class="flex items-center gap-4 text-[10px] text-[var(--color-text-muted)]">
              <span class="flex items-center gap-1.5">
                <svg width="10" height="12" viewBox="0 0 10 12"><rect x="0.5" y="0.5" width="9" height="11" rx="1.5" stroke="var(--color-accent)" fill="color-mix(in srgb, var(--color-accent) 15%, transparent)" stroke-width="1" /></svg>
                2.5G+
              </span>
              <span class="flex items-center gap-1.5">
                <svg width="10" height="12" viewBox="0 0 10 12"><rect x="0.5" y="0.5" width="9" height="11" rx="1.5" stroke="#f59e0b" fill="color-mix(in srgb, #f59e0b 15%, transparent)" stroke-width="1" /></svg>
                1G
              </span>
              <span class="flex items-center gap-1.5">
                <svg width="10" height="12" viewBox="0 0 10 12"><rect x="0.5" y="0.5" width="9" height="11" rx="1.5" stroke="var(--color-surface-500)" fill="none" stroke-width="1" /></svg>
                Off
              </span>
            </div>
          {/if}

          <!-- System stats -->
          {#if getNodeStats(selectedNode.mac)?.system}
            <div class="text-xs text-[var(--color-text-muted)] uppercase tracking-wider mt-4 mb-2">System</div>
            <div class="flex justify-between py-2.5 border-b border-[var(--color-border)]">
              <span class="text-[13px] text-[var(--color-text-muted)]">CPU</span>
              <span class="text-[13px] font-mono" style="color: {cpuPercent(getNodeStats(selectedNode.mac)) > 80 ? 'var(--color-danger)' : 'var(--color-text-primary)'}">{cpuPercent(getNodeStats(selectedNode.mac))}%</span>
            </div>
            <div class="flex justify-between py-2.5 border-b border-[var(--color-border)]">
              <span class="text-[13px] text-[var(--color-text-muted)]">Memory</span>
              <span class="text-[13px] font-mono text-[var(--color-text-primary)]">{memPercent(getNodeStats(selectedNode.mac))}%</span>
            </div>
          {/if}
          {#if getNodeStats(selectedNode.mac)?.temperature}
            <div class="text-xs text-[var(--color-text-muted)] uppercase tracking-wider mt-4 mb-2">Temperature</div>
            {#each Object.entries(getNodeStats(selectedNode.mac)?.temperature ?? {}).filter(([,v]) => v && v > 0) as [label, val]}
              <div class="flex justify-between py-2.5 border-b border-[var(--color-border)]">
                <span class="text-[13px] text-[var(--color-text-muted)]">{label === 'cpu' ? 'CPU' : label}</span>
                <span class="text-[13px] font-mono" style="color: {(val ?? 0) > 75 ? 'var(--color-danger)' : (val ?? 0) > 60 ? '#f59e0b' : 'var(--color-success)'}">{val?.toFixed(0)}&deg;C</span>
              </div>
            {/each}
          {/if}

          <div class="text-xs text-[var(--color-text-muted)] uppercase tracking-wider mt-4 mb-2">Device</div>
          {#each [
            { l: 'Model', v: selectedNode.model },
            { l: 'Product', v: selectedNode.productId },
            { l: 'Firmware', v: selectedNode.firmware },
            { l: 'Bands', v: String(selectedNode.bandCount) },
            { l: 'IP', v: selectedNode.ip },
          ] as row}
            <div class="flex justify-between py-2.5 border-b border-[var(--color-border)]">
              <span class="text-[13px] text-[var(--color-text-muted)]">{row.l}</span>
              <span class="text-[13px] text-[var(--color-text-primary)] font-mono">{row.v}</span>
            </div>
          {/each}
        </div>

      {:else if panelTab === 'management'}
        <div class="space-y-4">
          <div class="flex items-center justify-between py-3 border-b border-[var(--color-border)]">
            <span class="text-sm text-[var(--color-text-primary)]">LED</span>
            <div class="w-10 h-5 rounded-full transition-colors relative {selectedNode.config?.ledEnabled ? 'bg-[rgba(34,197,94,0.3)]' : 'bg-[var(--color-surface-500)]'}">
              <span class="absolute top-0.5 w-4 h-4 rounded-full transition-all {selectedNode.config?.ledEnabled ? 'left-5 bg-[var(--color-success)]' : 'left-0.5 bg-[var(--color-text-muted)]'}"></span>
            </div>
          </div>
          <div class="flex items-center justify-between py-3 border-b border-[var(--color-border)]">
            <span class="text-sm text-[var(--color-text-primary)]">Backhaul Priority</span>
            <span class="text-sm text-[var(--color-text-muted)] capitalize">{selectedNode.config?.backhaulPriority || 'auto'}</span>
          </div>
        </div>
      {/if}
    </div>
          </div>
        {:else}
          <div class="card p-8 text-center text-[var(--color-text-muted)] text-sm hidden lg:block">
            <Router size={32} strokeWidth={1} class="mx-auto mb-3 opacity-30" />
            <p>Select a node to view details</p>
          </div>
        {/if}
      </div>
    </div>
  {/if}
  {/if}<!-- end topology tab -->

  <!-- =================== WIFI TAB =================== -->
  {#if meshTab === 'wifi'}
    <div class="space-y-4">
      {#if wifiLoading}
        <div class="text-center py-12 text-[var(--color-text-muted)]">Loading WiFi configuration...</div>
      {:else}
        {#each wifiConfig as band, i}
          <div class="card p-5" style="background: linear-gradient(135deg, var(--color-surface-800) 60%, {bandColor(band.band)}08)">
            <div class="flex items-center justify-between mb-4">
              <div class="flex items-center gap-2">
                <span class="text-[10px] font-semibold px-2 py-0.5 rounded-full" style="background: color-mix(in srgb, {bandColor(band.band)} 15%, transparent); color: {bandColor(band.band)}">{band.band}</span>
                <span class="text-sm font-semibold text-[var(--color-text-primary)]">{band.ssid || '(not configured)'}</span>
              </div>
              <label class="flex items-center gap-2 text-xs text-[var(--color-text-muted)]">
                <span>Radio</span>
                <button class="w-8 h-4 rounded-full transition-colors relative {band.enabled ? 'bg-[rgba(0,111,255,0.3)]' : 'bg-[var(--color-surface-600)]'}"
                  onclick={() => { wifiConfig[i].enabled = !band.enabled; wifiDirty = true; }}>
                  <span class="absolute top-0.5 w-3 h-3 rounded-full transition-all {band.enabled ? 'left-4 bg-[var(--color-accent)]' : 'left-0.5 bg-[var(--color-text-muted)]'}"></span>
                </button>
              </label>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label class="block text-[11px] text-[var(--color-text-muted)] mb-1 uppercase tracking-wider">SSID</label>
                <input class="w-full px-3 py-2 bg-[var(--color-surface-700)] border border-[var(--color-border)] rounded-lg text-sm text-[var(--color-text-primary)] outline-none focus:border-[var(--color-accent)]"
                  bind:value={wifiConfig[i].ssid} oninput={() => wifiDirty = true} />
              </div>
              <div>
                <label class="block text-[11px] text-[var(--color-text-muted)] mb-1 uppercase tracking-wider">Password</label>
                <div class="relative">
                  <input class="w-full px-3 py-2 pr-9 bg-[var(--color-surface-700)] border border-[var(--color-border)] rounded-lg text-sm text-[var(--color-text-primary)] outline-none focus:border-[var(--color-accent)] font-mono"
                    type={showPasswords[i] ? 'text' : 'password'}
                    bind:value={wifiConfig[i].password} oninput={() => wifiDirty = true} />
                  <button class="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]"
                    onclick={() => showPasswords[i] = !showPasswords[i]}>
                    {#if showPasswords[i]}<EyeOff size={14} />{:else}<Eye size={14} />{/if}
                  </button>
                </div>
              </div>
              <div>
                <label class="block text-[11px] text-[var(--color-text-muted)] mb-1 uppercase tracking-wider">Security</label>
                <select class="w-full px-3 py-2 bg-[var(--color-surface-700)] border border-[var(--color-border)] rounded-lg text-sm text-[var(--color-text-primary)] outline-none"
                  bind:value={wifiConfig[i].authMode} onchange={() => wifiDirty = true}>
                  <option value="psk2">WPA2-Personal</option>
                  <option value="psk2sae">WPA2/WPA3</option>
                  <option value="sae">WPA3-Personal</option>
                  <option value="open">Open (No Security)</option>
                </select>
              </div>
              <div class="flex items-end gap-4">
                <label class="flex items-center gap-2 text-xs text-[var(--color-text-muted)] cursor-pointer">
                  <input type="checkbox" bind:checked={wifiConfig[i].hidden} onchange={() => wifiDirty = true} />
                  Hidden SSID
                </label>
              </div>
            </div>
            <div class="flex justify-end mt-4">
              <button class="px-4 py-1.5 rounded-lg text-sm font-medium bg-[var(--color-accent)] text-white hover:brightness-110 transition-all disabled:opacity-50"
                disabled={wifiApplying[band.bandIndex]} onclick={() => saveWifi(band.bandIndex)}>
                {wifiApplying[band.bandIndex] ? 'Applying...' : 'Apply'}
              </button>
            </div>
          </div>
        {/each}
      {/if}
    </div>
  {/if}

  <!-- =================== GUEST NETWORKS TAB =================== -->
  {#if meshTab === 'guest'}
    <div class="space-y-4">
      {#if guestLoading}
        <div class="text-center py-12 text-[var(--color-text-muted)]">Loading guest networks...</div>
      {:else}
        {#each [0, 1, 2] as bandIdx}
          {@const bandGuests = guestConfig.filter(g => g.bandIndex === bandIdx)}
          {#if bandGuests.length > 0}
            <div>
              <div class="flex items-center gap-2 mb-2">
                <span class="text-[10px] font-semibold px-2 py-0.5 rounded-full" style="background: color-mix(in srgb, {bandColor(bandGuests[0].band)} 15%, transparent); color: {bandColor(bandGuests[0].band)}">{bandGuests[0].band}</span>
                <span class="text-xs text-[var(--color-text-muted)]">Guest Networks</span>
              </div>
              <div class="space-y-2">
                {#each bandGuests as guest, gi}
                  {@const gIdx = guestConfig.indexOf(guest)}
                  <div class="card p-4 transition-opacity {guest.enabled ? '' : 'opacity-50'}">
                    <div class="flex items-center justify-between mb-3">
                      <span class="text-sm font-medium text-[var(--color-text-primary)]">Guest {guest.guestId}: {guest.ssid || '(not set)'}</span>
                      <button class="w-8 h-4 rounded-full transition-colors relative {guest.enabled ? 'bg-[rgba(0,111,255,0.3)]' : 'bg-[var(--color-surface-600)]'}"
                        onclick={() => { guestConfig[gIdx].enabled = !guest.enabled; saveGuest(guest.bandIndex, guest.guestId); }}>
                        <span class="absolute top-0.5 w-3 h-3 rounded-full transition-all {guest.enabled ? 'left-4 bg-[var(--color-accent)]' : 'left-0.5 bg-[var(--color-text-muted)]'}"></span>
                      </button>
                    </div>
                    {#if guest.enabled}
                      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                        <div>
                          <label class="block text-[11px] text-[var(--color-text-muted)] mb-1">SSID</label>
                          <input class="w-full px-3 py-1.5 bg-[var(--color-surface-700)] border border-[var(--color-border)] rounded-lg text-sm text-[var(--color-text-primary)] outline-none focus:border-[var(--color-accent)]"
                            bind:value={guestConfig[gIdx].ssid} />
                        </div>
                        <div>
                          <label class="block text-[11px] text-[var(--color-text-muted)] mb-1">Password</label>
                          <input class="w-full px-3 py-1.5 bg-[var(--color-surface-700)] border border-[var(--color-border)] rounded-lg text-sm text-[var(--color-text-primary)] outline-none focus:border-[var(--color-accent)] font-mono"
                            bind:value={guestConfig[gIdx].password} />
                        </div>
                        <div class="flex items-end gap-3 flex-wrap">
                          <label class="flex items-center gap-1.5 text-[11px] text-[var(--color-text-muted)]">
                            <input type="checkbox" bind:checked={guestConfig[gIdx].isolation} /> Isolation
                          </label>
                          <label class="flex items-center gap-1.5 text-[11px] text-[var(--color-text-muted)]">
                            <input type="checkbox" bind:checked={guestConfig[gIdx].lanAccess} /> LAN Access
                          </label>
                        </div>
                      </div>
                      <div class="flex justify-end mt-3">
                        <button class="px-3 py-1 rounded-lg text-xs font-medium bg-[var(--color-accent)] text-white hover:brightness-110 disabled:opacity-50"
                          disabled={guestApplying[`${guest.bandIndex}-${guest.guestId}`]} onclick={() => saveGuest(guest.bandIndex, guest.guestId)}>
                          {guestApplying[`${guest.bandIndex}-${guest.guestId}`] ? 'Applying...' : 'Save'}
                        </button>
                      </div>
                    {/if}
                  </div>
                {/each}
              </div>
            </div>
          {/if}
        {/each}
      {/if}
    </div>
  {/if}

  <!-- =================== RADIOS TAB =================== -->
  {#if meshTab === 'radios'}
    <div class="space-y-4">
      {#if radioLoading}
        <div class="text-center py-12 text-[var(--color-text-muted)]">Loading radio configuration...</div>
      {:else}
        {#each radioConfig as radio, ri}
          <div class="card p-5" style="background: linear-gradient(135deg, var(--color-surface-800) 60%, {bandColor(radio.band)}08)">
            <div class="flex items-center justify-between mb-4">
              <div class="flex items-center gap-2">
                <Radio size={16} style="color: {bandColor(radio.band)}" />
                <span class="text-[10px] font-semibold px-2 py-0.5 rounded-full" style="background: color-mix(in srgb, {bandColor(radio.band)} 15%, transparent); color: {bandColor(radio.band)}">{radio.band}</span>
                <span class="text-sm font-semibold text-[var(--color-text-primary)]">Radio</span>
              </div>
              <button class="w-8 h-4 rounded-full transition-colors relative {radio.enabled ? 'bg-[rgba(0,111,255,0.3)]' : 'bg-[var(--color-surface-600)]'}"
                onclick={() => { radioConfig[ri].enabled = !radio.enabled; }}>
                <span class="absolute top-0.5 w-3 h-3 rounded-full transition-all {radio.enabled ? 'left-4 bg-[var(--color-accent)]' : 'left-0.5 bg-[var(--color-text-muted)]'}"></span>
              </button>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label class="block text-[11px] text-[var(--color-text-muted)] mb-1 uppercase tracking-wider">Channel</label>
                <input type="number" class="w-full px-3 py-2 bg-[var(--color-surface-700)] border border-[var(--color-border)] rounded-lg text-sm text-[var(--color-text-primary)] outline-none focus:border-[var(--color-accent)] font-mono"
                  bind:value={radioConfig[ri].channel} placeholder="0 = Auto" />
                <div class="text-[10px] text-[var(--color-text-muted)] mt-0.5">0 = Auto</div>
              </div>
              <div>
                <label class="block text-[11px] text-[var(--color-text-muted)] mb-1 uppercase tracking-wider">Bandwidth</label>
                <select class="w-full px-3 py-2 bg-[var(--color-surface-700)] border border-[var(--color-border)] rounded-lg text-sm text-[var(--color-text-primary)] outline-none"
                  bind:value={radioConfig[ri].bandwidth}>
                  <option value="1">20 MHz</option>
                  <option value="2">40 MHz</option>
                  <option value="3">80 MHz</option>
                  <option value="5">160 MHz</option>
                  <option value="0">Auto</option>
                </select>
              </div>
              <div>
                <label class="block text-[11px] text-[var(--color-text-muted)] mb-1 uppercase tracking-wider">Country</label>
                <input class="w-full px-3 py-2 bg-[var(--color-surface-700)] border border-[var(--color-border)] rounded-lg text-sm text-[var(--color-text-primary)] outline-none font-mono"
                  bind:value={radioConfig[ri].countryCode} disabled />
              </div>
            </div>
            <div class="flex justify-end mt-4">
              <button class="px-4 py-1.5 rounded-lg text-sm font-medium bg-[var(--color-accent)] text-white hover:brightness-110 disabled:opacity-50"
                disabled={radioApplying[radio.bandIndex]} onclick={() => saveRadio(radio.bandIndex)}>
                {radioApplying[radio.bandIndex] ? 'Applying...' : 'Apply'}
              </button>
            </div>
          </div>
        {/each}
      {/if}
    </div>
  {/if}

  <!-- =================== ADD NODE TAB =================== -->
  {#if meshTab === 'addnode'}
    <div class="space-y-4">
      <div class="flex items-center justify-between">
        <p class="text-sm text-[var(--color-text-muted)]">Search for nearby ASUS devices to add to your mesh network.</p>
        <button class="px-4 py-2 rounded-xl text-sm font-medium bg-[var(--color-accent)] text-white hover:brightness-110 disabled:opacity-50 flex items-center gap-2"
          disabled={scanning} onclick={scanNodes}>
          <Search size={14} class={scanning ? 'animate-spin' : ''} />
          {scanning ? 'Scanning...' : 'Scan for Nodes'}
        </button>
      </div>

      {#if discoveredNodes.length > 0}
        <div class="space-y-2">
          {#each discoveredNodes as node}
            <div class="card p-4 flex items-center justify-between">
              <div class="flex items-center gap-3">
                <div class="w-10 h-10 rounded-lg bg-[var(--color-accent-muted)] text-[var(--color-accent-light)] flex items-center justify-center">
                  <Router size={18} />
                </div>
                <div>
                  <div class="text-sm font-medium text-[var(--color-text-primary)]">{node.model || node.mac}</div>
                  <div class="text-[11px] text-[var(--color-text-muted)] font-mono">{node.mac}{node.ip ? ` · ${node.ip}` : ''}</div>
                </div>
              </div>
              <button class="px-4 py-1.5 rounded-lg text-sm font-medium bg-[var(--color-success)] text-white hover:brightness-110 disabled:opacity-50 flex items-center gap-1.5"
                disabled={adding === node.mac} onclick={() => addMeshNode(node.mac)}>
                <Plus size={14} />
                {adding === node.mac ? 'Adding...' : 'Add to Mesh'}
              </button>
            </div>
          {/each}
        </div>
      {:else if !scanning}
        <div class="card p-8 text-center">
          <Router size={40} strokeWidth={1} class="mx-auto mb-3 text-[var(--color-text-muted)] opacity-30" />
          <p class="text-sm text-[var(--color-text-muted)]">No discoverable nodes found. Make sure the new device is powered on and in pairing mode.</p>
        </div>
      {/if}
    </div>
  {/if}

  <!-- =================== ASUS SETTINGS TAB =================== -->
  {#if meshTab === 'settings'}
    <MeshSettings />
  {/if}

</div>

<!-- Bind AP selector modal -->
{#if bindModalClient}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center" onclick={() => bindModalClient = null}>
    <div class="card p-6 w-96 max-w-[90vw]" onclick={(e) => e.stopPropagation()}>
      <h3 class="text-base font-semibold text-[var(--color-text-primary)] mb-1">Bind Client to AP</h3>
      <p class="text-xs text-[var(--color-text-muted)] mb-4">Force <b class="text-[var(--color-text-primary)]">{bindModalClient.name}</b> ({bindModalClient.mac}) to connect to a specific node.</p>
      <div class="space-y-1.5 mb-4">
        {#each nodes.filter(n => n.online) as node}
          <button class="w-full flex items-center gap-3 p-2.5 rounded-lg border transition-all text-left
            {bindTargetMac === node.mac ? 'border-[var(--color-accent)] bg-[var(--color-accent)]/8' : 'border-[var(--color-border)] hover:border-[var(--color-accent)]/50'}"
            onclick={() => bindTargetMac = node.mac}>
            <Router size={16} class="{bindTargetMac === node.mac ? 'text-[var(--color-accent-light)]' : 'text-[var(--color-text-muted)]'}" />
            <div class="flex-1 min-w-0">
              <div class="text-sm font-medium text-[var(--color-text-primary)]">{node.alias}</div>
              <div class="text-[10px] text-[var(--color-text-muted)]">{node.model} &middot; {node.ip}</div>
            </div>
            {#if bindModalClient.connectedTo === node.mac}
              <span class="text-[9px] px-1.5 py-0.5 rounded-full bg-[var(--color-accent-muted)] text-[var(--color-accent-light)]">Current</span>
            {/if}
          </button>
        {/each}
      </div>
      <div class="flex justify-end gap-2">
        <button class="px-3 py-1.5 rounded-lg text-sm font-medium bg-[var(--color-surface-700)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-600)] transition-colors"
          onclick={() => bindModalClient = null}>Cancel</button>
        <button class="px-3 py-1.5 rounded-lg text-sm font-medium bg-[var(--color-accent)] text-white hover:brightness-110 transition-all disabled:opacity-50"
          disabled={!bindTargetMac} onclick={confirmBind}>Bind</button>
      </div>
    </div>
  </div>
{/if}

<!-- Bind progress modal -->
{#if bindLoading}
  <div class="fixed inset-0 bg-black/60 backdrop-blur-sm z-[60] flex items-center justify-center">
    <div class="card p-8 w-80 text-center">
      <div class="w-14 h-14 rounded-full bg-[var(--color-accent-muted)] text-[var(--color-accent-light)] flex items-center justify-center mx-auto mb-4" style="animation: pulse 1.5s ease-in-out infinite">
        <Wifi size={28} strokeWidth={1.5} />
      </div>
      <div class="text-sm text-[var(--color-text-primary)] font-medium mb-3">{bindMessage}</div>
      <div class="w-full h-1.5 bg-[var(--color-surface-600)] rounded-full overflow-hidden">
        <div class="h-full rounded-full bg-[var(--color-accent)] transition-all duration-500" style="width: {bindProgress}%"></div>
      </div>
      <div class="text-[11px] text-[var(--color-text-muted)] mt-2 font-mono">{bindProgress}%</div>
    </div>
  </div>
{/if}

<style>
  @keyframes pulse { 0%, 100% { opacity: 0.7; transform: scale(1); } 50% { opacity: 1; transform: scale(1.05); } }
  .node-connector {
    position: relative;
  }
  .node-connector::before {
    content: '';
    position: absolute;
    left: -36px;
    top: 50%;
    transform: translateY(-50%);
    width: 36px;
    height: 3px;
    border-radius: 1.5px;
    background: var(--lc, var(--color-success));
    box-shadow: 0 0 6px color-mix(in srgb, var(--lc, var(--color-success)) 40%, transparent);
  }
</style>
