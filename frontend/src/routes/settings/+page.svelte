<script lang="ts">
  import { onMount } from 'svelte';
  import { api } from '#lib/api/client.ts';
  import { connected } from '#lib/stores/websocket.ts';
  import { username, logout } from '#lib/stores/auth.ts';
  import { HardDrive, Server, Package, Power, RefreshCw, LogOut, Info, Plus, Trash2, Network, Gauge, Cpu } from '@lucide/svelte';
  import MqttSettings from '#lib/components/MqttSettings.svelte';

  interface Plugin { name: string; version: string; description: string; }
  type Tab = 'network' | 'speed' | 'homeassistant' | 'system' | 'plugins';
  let activeTab = $state<Tab>('network');

  // System data
  let plugins = $state<Plugin[]>([]);
  let board = $state<Record<string, unknown> | null>(null);
  let memory = $state<{ total: number; used: number; buffers: number; cached: number; available: number; percent: number } | null>(null);
  let storage = $state<{ root: { total: number; used: number; available: number; percent: number }; tmp: { total: number; used: number; available: number; percent: number } } | null>(null);
  let uptime = $state(0);
  let rebooting = $state(false);
  let restarting = $state(false);

  // Network config
  interface NetInterface { '.type': string; '.name': string; '.anonymous': boolean; proto?: string; ipaddr?: string; netmask?: string; gateway?: string; dns?: string | string[]; device?: string; [key: string]: unknown; }
  let interfaces = $state<NetInterface[]>([]);
  let netDirty = $state(false);
  let netApplying = $state(false);
  let netLoading = $state(true);
  let expandedIface = $state('');

  // Speed config
  let downloadMax = $state(1000);
  let uploadMax = $state(250);
  let steering = $state('');
  let steeringSaving = $state(false);
  let steeringMsg = $state('');
  const steeringModes = [
    { id: '0', label: 'Off', hint: 'Each port\'s traffic is handled where its interrupt lands' },
    { id: '1', label: 'One core per port', hint: 'OpenWrt\'s default: each port is pinned to one core' },
    { id: '2', label: 'All cores', hint: 'Spreads each port\'s traffic over all cores. Best for multi-gigabit and PPPoE' },
  ];

  async function loadSteering() {
    try { steering = (await api<{ mode: string }>('/api/network/packet-steering')).mode; } catch {}
  }

  async function saveSteering(mode: string) {
    steeringSaving = true;
    steeringMsg = '';
    try {
      steering = (await api<{ mode: string }>('/api/network/packet-steering', { method: 'PUT', body: JSON.stringify({ mode }) })).mode;
      steeringMsg = 'Applied. The other router follows within a minute.';
    } catch (e: any) {
      steeringMsg = e?.message || 'Failed';
    } finally {
      steeringSaving = false;
    }
  }

  let speedServer = $state('');
  let speedServers = $state<{ id: string; name: string; location: string }[]>([]);
  let serversError = $state('');
  let speedSaving = $state(false);
  let speedMsg = $state('');
  let speedErr = $state(false);

  async function loadNetwork() {
    netLoading = true;
    const data = await api<{ interfaces: NetInterface[] }>('/api/network/config').catch(() => ({ interfaces: [] }));
    interfaces = data.interfaces;
    netDirty = false;
    netLoading = false;
  }

  async function saveInterface(name: string) {
    const iface = interfaces.find(i => i['.name'] === name);
    if (!iface) return;
    const body: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(iface)) {
      if (!k.startsWith('.')) body[k] = v;
    }
    await api(`/api/network/config/${name}`, { method: 'PUT', body: JSON.stringify(body) });
    netDirty = true;
  }

  async function addInterface() {
    const name = prompt('Interface name (e.g. guest, iot):');
    if (!name) return;
    await api('/api/network/config', { method: 'POST', body: JSON.stringify({ name, proto: 'dhcp' }) });
    await loadNetwork();
    netDirty = true;
  }

  async function deleteInterface(name: string) {
    if (!confirm(`Delete interface "${name}"?`)) return;
    await api(`/api/network/config/${name}`, { method: 'DELETE' });
    await loadNetwork();
    netDirty = true;
  }

  async function applyNetwork() {
    netApplying = true;
    await api('/api/network/apply', { method: 'POST' });
    netApplying = false;
    netDirty = false;
    await loadNetwork();
  }

  async function revertNetwork() {
    await api('/api/network/revert', { method: 'POST' });
    await loadNetwork();
    netDirty = false;
  }

  async function loadSpeedServers() {
    try {
      speedServers = (await api<{ servers: { id: string; name: string; location: string }[] }>('/api/diagnostics/speedtest/servers')).servers;
      serversError = '';
    } catch (e: any) {
      serversError = e?.message || 'Could not load servers';
    }
  }

  async function loadSpeedConfig() {
    const data = await api<{ downloadMax: number; uploadMax: number; server?: string }>('/api/system/speed-config').catch(() => ({ downloadMax: 1000, uploadMax: 250, server: '' }));
    downloadMax = data.downloadMax;
    uploadMax = data.uploadMax;
    speedServer = data.server ?? '';
  }

  async function saveSpeedConfig() {
    speedSaving = true;
    speedMsg = '';
    try {
      await api('/api/system/speed-config', { method: 'PUT', body: JSON.stringify({ downloadMax, uploadMax, server: speedServer }) });
      await loadSpeedConfig();
      speedErr = false;
      speedMsg = 'Saved';
    } catch (e: any) {
      speedErr = true;
      speedMsg = e?.message || 'Save failed';
    } finally {
      speedSaving = false;
    }
  }

  async function restartServer() {
    restarting = true;
    await api('/api/system/restart', { method: 'POST' }).catch(() => {});
    setTimeout(() => location.reload(), 3000);
  }

  async function rebootRouter() {
    if (!confirm('Reboot the router? This will interrupt all connections.')) return;
    rebooting = true;
    await api('/api/system/reboot', { method: 'POST' }).catch(() => {});
  }

  function formatUptime(s: number): string {
    const d = Math.floor(s / 86400); const h = Math.floor((s % 86400) / 3600); const m = Math.floor((s % 3600) / 60);
    if (d > 0) return `${d}d ${h}h`; if (h > 0) return `${h}h`; return `${m}m`;
  }

  function formatBytes(b: number): string {
    if (b >= 1e9) return (b / 1e9).toFixed(1) + ' GB'; if (b >= 1e6) return (b / 1e6).toFixed(0) + ' MB'; return (b / 1e3).toFixed(0) + ' KB';
  }

  const input = 'w-full px-3 py-2 bg-[var(--color-surface-700)] border border-[var(--color-border)] rounded-lg text-sm text-[var(--color-text-primary)] outline-none focus:border-[var(--color-accent)]';
  const label = 'block text-[11px] text-[var(--color-text-muted)] mb-1 uppercase tracking-wider font-medium';

  onMount(async () => {
    const [p, b, m] = await Promise.all([
      api<{ plugins: Plugin[] }>('/api/plugins').catch(() => ({ plugins: [] })),
      api<Record<string, unknown>>('/api/system/board').catch(() => null),
      api<any>('/api/system/info').catch(() => null),
    ]);
    plugins = p.plugins;
    board = b;
    if (m) { memory = m.memory; storage = m.storage; uptime = m.uptime; }
    await Promise.all([loadNetwork(), loadSpeedConfig(), loadSteering()]);
    loadSpeedServers();
  });
</script>

<div class="page-enter space-y-6">
  <div>
    <h1 class="text-2xl font-semibold text-[var(--color-text-primary)]">Settings</h1>
    <p class="text-sm text-[var(--color-text-muted)]">Router configuration</p>
  </div>

  <!-- Tabs -->
  <div class="flex gap-1 p-1 rounded-xl bg-[var(--color-surface-800)] border border-[var(--color-border)] overflow-x-auto">
    {#each [
      { id: 'network', label: 'Network' },
      { id: 'speed', label: 'Internet Speed' },
      { id: 'homeassistant', label: 'Home Assistant' },
      { id: 'system', label: 'System' },
      { id: 'plugins', label: 'Plugins' },
    ] as tab}
      <button class="px-4 py-1.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap
        {activeTab === tab.id ? 'bg-[var(--color-accent)]/12 text-[var(--color-accent-light)]' : 'text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]'}"
        onclick={() => activeTab = tab.id as Tab}>
        {tab.label}
      </button>
    {/each}
  </div>

  <!-- =================== NETWORK TAB =================== -->
  {#if activeTab === 'network'}
    <div class="space-y-4">
      <div class="flex items-center justify-between">
        <span class="text-sm text-[var(--color-text-muted)]">{interfaces.length} interfaces configured</span>
        <button class="px-3 py-1.5 rounded-lg text-sm font-medium bg-[var(--color-accent)] text-white hover:brightness-110 transition-all flex items-center gap-1.5"
          onclick={addInterface}>
          <Plus size={14} /> Add Interface
        </button>
      </div>

      {#if netLoading}
        <div class="text-center py-12 text-[var(--color-text-muted)]">Loading network config...</div>
      {:else}
        {#each interfaces as iface, idx}
          {@const name = iface['.name'] as string}
          {@const expanded = expandedIface === name}
          <div class="card overflow-hidden">
            <!-- Header -->
            <button class="w-full flex items-center justify-between px-5 py-3 text-left hover:bg-[var(--color-surface-700)]/30 transition-colors"
              onclick={() => expandedIface = expanded ? '' : name}>
              <div class="flex items-center gap-3">
                <Network size={16} class="text-[var(--color-accent-light)]" />
                <div>
                  <span class="text-sm font-semibold text-[var(--color-text-primary)] uppercase">{name}</span>
                  <span class="text-xs text-[var(--color-text-muted)] ml-2">{iface.proto ?? 'none'}</span>
                </div>
              </div>
              <div class="flex items-center gap-2">
                {#if iface.ipaddr}
                  <span class="text-xs font-mono text-[var(--color-text-muted)]">{iface.ipaddr}</span>
                {/if}
                <span class="text-[var(--color-text-muted)] text-xs">{expanded ? '▲' : '▼'}</span>
              </div>
            </button>

            <!-- Expanded edit form -->
            {#if expanded}
              <div class="px-5 py-4 border-t border-[var(--color-border)] space-y-4">
                <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  <div>
                    <label class={label}>Protocol</label>
                    <select class={input} bind:value={interfaces[idx].proto}
                      onchange={() => saveInterface(name)}>
                      <option value="dhcp">DHCP Client</option>
                      <option value="static">Static IP</option>
                      <option value="pppoe">PPPoE</option>
                      <option value="none">None (Unmanaged)</option>
                    </select>
                  </div>
                  <div>
                    <label class={label}>Device</label>
                    <input class="{input} font-mono" value={iface.device ?? ''} onchange={(e) => { interfaces[idx].device = (e.target as HTMLInputElement).value; saveInterface(name); }} />
                  </div>
                  {#if iface.proto === 'static'}
                    <div>
                      <label class={label}>IP Address</label>
                      <input class="{input} font-mono" value={iface.ipaddr ?? ''} placeholder="192.168.1.1" onchange={(e) => { interfaces[idx].ipaddr = (e.target as HTMLInputElement).value; saveInterface(name); }} />
                    </div>
                    <div>
                      <label class={label}>Netmask</label>
                      <input class="{input} font-mono" value={iface.netmask ?? ''} placeholder="255.255.255.0" onchange={(e) => { interfaces[idx].netmask = (e.target as HTMLInputElement).value; saveInterface(name); }} />
                    </div>
                    <div>
                      <label class={label}>Gateway</label>
                      <input class="{input} font-mono" value={iface.gateway ?? ''} placeholder="192.168.1.1" onchange={(e) => { interfaces[idx].gateway = (e.target as HTMLInputElement).value; saveInterface(name); }} />
                    </div>
                  {/if}
                  {#if iface.proto === 'pppoe'}
                    <div>
                      <label class={label}>Username</label>
                      <input class={input} value={iface.username ?? ''} onchange={(e) => { (interfaces[idx] as any).username = (e.target as HTMLInputElement).value; saveInterface(name); }} />
                    </div>
                    <div>
                      <label class={label}>Password</label>
                      <input class={input} type="password" value={iface.password ?? ''} onchange={(e) => { (interfaces[idx] as any).password = (e.target as HTMLInputElement).value; saveInterface(name); }} />
                    </div>
                  {/if}
                  <div>
                    <label class={label}>DNS Servers</label>
                    <input class="{input} font-mono" value={Array.isArray(iface.dns) ? iface.dns.join(' ') : iface.dns ?? ''} placeholder="1.1.1.1 8.8.8.8"
                      onchange={(e) => { interfaces[idx].dns = (e.target as HTMLInputElement).value.split(/\s+/).filter(Boolean); saveInterface(name); }} />
                  </div>
                </div>

                <div class="flex justify-between">
                  <button class="px-3 py-1.5 rounded-lg text-sm font-medium bg-[rgba(255,69,58,0.1)] text-[var(--color-danger)] hover:bg-[rgba(255,69,58,0.2)] transition-colors flex items-center gap-1.5"
                    onclick={() => deleteInterface(name)}>
                    <Trash2 size={13} /> Delete
                  </button>
                </div>
              </div>
            {/if}
          </div>
        {/each}
      {/if}

      <!-- Packet steering -->
      <div class="card p-5">
        <div class="flex items-center gap-2 mb-1">
          <Cpu size={16} class="text-[var(--color-accent-light)]" />
          <span class="text-sm font-semibold text-[var(--color-text-primary)]">Packet steering</span>
        </div>
        <p class="text-xs text-[var(--color-text-muted)] mb-4">
          Which CPU cores process incoming traffic. Applies to both routers, without interrupting the network.
        </p>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {#each steeringModes as m (m.id)}
            <button class="text-left px-3 py-2.5 rounded-lg border transition-colors disabled:opacity-50
              {steering === m.id ? 'border-[var(--color-accent)] bg-[var(--color-accent)]/10' : 'border-[var(--color-border)] hover:bg-[var(--color-surface-700)]/40'}"
              disabled={steeringSaving} onclick={() => steering !== m.id && saveSteering(m.id)}>
              <div class="text-sm font-medium text-[var(--color-text-primary)]">{m.label}</div>
              <div class="text-[11px] text-[var(--color-text-muted)] mt-0.5">{m.hint}</div>
            </button>
          {/each}
        </div>
        {#if steeringMsg}<p class="text-xs text-[var(--color-text-muted)] mt-3">{steeringMsg}</p>{/if}
      </div>
    </div>

    <!-- Apply bar -->
    {#if netDirty}
      <div class="fixed bottom-0 left-0 lg:left-[68px] right-0 bg-[var(--color-surface-800)] border-t border-[var(--color-border)] px-4 lg:px-6 py-3 flex items-center justify-between z-30">
        <span class="text-sm text-[var(--color-text-muted)]">Network config changed</span>
        <div class="flex gap-2">
          <button class="px-3 py-1.5 rounded-lg text-sm font-medium bg-[var(--color-surface-700)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-600)] transition-colors"
            onclick={revertNetwork}>Discard</button>
          <button class="px-3 py-1.5 rounded-lg text-sm font-medium bg-[var(--color-accent)] text-white hover:brightness-110 disabled:opacity-50"
            disabled={netApplying} onclick={applyNetwork}>
            {netApplying ? 'Restarting...' : 'Apply & Restart Network'}
          </button>
        </div>
      </div>
    {/if}

  <!-- =================== INTERNET SPEED TAB =================== -->
  {:else if activeTab === 'speed'}
    <div class="card p-5 max-w-lg">
      <div class="flex items-center gap-2 mb-4">
        <Gauge size={16} class="text-[var(--color-accent-light)]" />
        <span class="text-sm font-semibold text-[var(--color-text-primary)]">Internet Connection Speed</span>
      </div>
      <p class="text-xs text-[var(--color-text-muted)] mb-4">Set your ISP's maximum speeds. Used to scale speed test gauges and calculate bandwidth utilization percentages.</p>
      <div class="grid grid-cols-2 gap-4">
        <div>
          <label class={label}>Max Download (Mbps)</label>
          <input type="number" class="{input} font-mono" bind:value={downloadMax} />
        </div>
        <div>
          <label class={label}>Max Upload (Mbps)</label>
          <input type="number" class="{input} font-mono" bind:value={uploadMax} />
        </div>
      </div>
      <div class="mt-4">
        <label class={label}>Speed test server</label>
        <select class={input} bind:value={speedServer}>
          <option value="">Automatic (lowest ping)</option>
          {#if speedServer && !speedServers.some(s => s.id === speedServer)}
            <option value={speedServer}>Server {speedServer}</option>
          {/if}
          {#each speedServers as s (s.id)}
            <option value={s.id}>{s.name} · {s.location}</option>
          {/each}
        </select>
        <p class="text-xs text-[var(--color-text-muted)] mt-1.5">
          {serversError || 'Automatic can pick a nearby server that can\'t fill a fast line. If results look low, choose a server here.'}
        </p>
      </div>
      <div class="flex justify-end items-center gap-3 mt-4">
        {#if speedMsg}
          <span class="text-xs {speedErr ? 'text-red-400' : 'text-[var(--color-text-muted)]'}">{speedMsg}</span>
        {/if}
        <button class="px-4 py-1.5 rounded-lg text-sm font-medium bg-[var(--color-accent)] text-white hover:brightness-110 disabled:opacity-50"
          disabled={speedSaving} onclick={saveSpeedConfig}>
          {speedSaving ? 'Saving...' : 'Save'}
        </button>
      </div>
    </div>

  <!-- =================== HOME ASSISTANT TAB =================== -->
  {:else if activeTab === 'homeassistant'}
    <MqttSettings {input} {label} />

  <!-- =================== SYSTEM TAB =================== -->
  {:else if activeTab === 'system'}
    <!-- System info -->
    {#if board}
      <div class="card p-5">
        <h2 class="text-xs text-[var(--color-text-muted)] uppercase tracking-widest mb-4">System Information</h2>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-8">
          {#each [
            { l: 'Hostname', v: board.hostname },
            { l: 'Model', v: board.model },
            { l: 'Architecture', v: board.system },
            { l: 'Kernel', v: board.kernel },
            { l: 'Board', v: board.board_name },
            { l: 'Uptime', v: uptime ? formatUptime(uptime) : '—' },
          ] as row}
            <div class="flex justify-between py-2.5 border-b border-[var(--color-border)]">
              <span class="text-[13px] text-[var(--color-text-muted)]">{row.l}</span>
              <span class="text-[13px] text-[var(--color-text-primary)] font-mono">{row.v}</span>
            </div>
          {/each}
        </div>
      </div>
    {/if}

    <!-- Memory + Storage + Connection -->
    <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
      {#if memory}
        <div class="card p-5">
          <div class="flex items-center gap-2 text-sm text-[var(--color-text-muted)] mb-3">
            <HardDrive size={15} /> Memory
          </div>
          <div class="flex items-center justify-between mb-2">
            <span class="text-xl font-bold font-mono text-[var(--color-text-primary)]">{memory.percent}%</span>
            <span class="text-[11px] font-mono text-[var(--color-text-muted)]">{formatBytes(memory.used)} / {formatBytes(memory.total)}</span>
          </div>
          <div class="w-full h-1.5 bg-[var(--color-surface-700)] rounded-full overflow-hidden mb-3">
            <div class="h-full rounded-full" style="width: {memory.percent}%; background: {memory.percent > 80 ? 'var(--color-danger)' : 'var(--color-accent)'}"></div>
          </div>
          <div class="space-y-1 text-[11px]">
            <div class="flex justify-between"><span class="text-[var(--color-text-muted)]">Buffers</span><span class="font-mono text-[var(--color-text-secondary)]">{formatBytes(memory.buffers)}</span></div>
            <div class="flex justify-between"><span class="text-[var(--color-text-muted)]">Cached</span><span class="font-mono text-[var(--color-text-secondary)]">{formatBytes(memory.cached)}</span></div>
          </div>
        </div>
      {/if}

      {#if storage}
        <div class="card p-5">
          <div class="flex items-center gap-2 text-sm text-[var(--color-text-muted)] mb-3">
            <HardDrive size={15} /> Storage
          </div>
          <div class="mb-3">
            <div class="flex items-center justify-between mb-1">
              <span class="text-[11px] text-[var(--color-text-muted)]">Root (/overlay)</span>
              <span class="text-[11px] font-mono text-[var(--color-text-muted)]">{formatBytes(storage.root.used)} / {formatBytes(storage.root.total)}</span>
            </div>
            <div class="w-full h-1.5 bg-[var(--color-surface-700)] rounded-full overflow-hidden">
              <div class="h-full rounded-full" style="width: {storage.root.percent}%; background: {storage.root.percent > 80 ? 'var(--color-danger)' : 'var(--color-accent)'}"></div>
            </div>
          </div>
          <div>
            <div class="flex items-center justify-between mb-1">
              <span class="text-[11px] text-[var(--color-text-muted)]">Temp (/tmp)</span>
              <span class="text-[11px] font-mono text-[var(--color-text-muted)]">{formatBytes(storage.tmp.used)} / {formatBytes(storage.tmp.total)}</span>
            </div>
            <div class="w-full h-1.5 bg-[var(--color-surface-700)] rounded-full overflow-hidden">
              <div class="h-full rounded-full" style="width: {storage.tmp.percent}%; background: {storage.tmp.percent > 80 ? 'var(--color-danger)' : 'var(--color-accent)'}"></div>
            </div>
          </div>
        </div>
      {/if}

      <div class="card p-5">
        <div class="flex items-center gap-2 text-sm text-[var(--color-text-muted)] mb-3">
          <Server size={15} /> Connection
        </div>
        <div class="flex justify-between py-2 border-b border-[var(--color-border)]">
          <span class="text-[13px] text-[var(--color-text-muted)]">WebSocket</span>
          <span class="flex items-center gap-2 text-[13px]">
            <span class="w-1.5 h-1.5 rounded-full {$connected ? 'bg-[var(--color-success)]' : 'bg-[var(--color-danger)]'}"></span>
            <span class="{$connected ? 'text-[var(--color-success)]' : 'text-[var(--color-danger)]'}">{$connected ? 'Connected' : 'Disconnected'}</span>
          </span>
        </div>
        <div class="flex justify-between py-2">
          <span class="text-[13px] text-[var(--color-text-muted)]">Signed in as</span>
          <span class="text-[13px] text-[var(--color-text-primary)] font-mono">{$username}</span>
        </div>
      </div>
    </div>

    <!-- Actions -->
    <div class="card p-5">
      <h2 class="text-xs text-[var(--color-text-muted)] uppercase tracking-widest mb-4">Actions</h2>
      <div class="flex flex-wrap gap-3">
        <button class="flex items-center gap-2 px-4 py-2 rounded-xl bg-[var(--color-surface-700)] text-sm font-medium text-[var(--color-text-primary)] hover:bg-[var(--color-surface-600)] transition-colors disabled:opacity-50"
          onclick={restartServer} disabled={restarting}>
          <RefreshCw size={14} class={restarting ? 'animate-spin' : ''} />
          {restarting ? 'Restarting...' : 'Restart Server'}
        </button>
        <button class="flex items-center gap-2 px-4 py-2 rounded-xl bg-[rgba(255,69,58,0.1)] text-sm font-medium text-[var(--color-danger)] hover:bg-[rgba(255,69,58,0.2)] transition-colors disabled:opacity-50"
          onclick={rebootRouter} disabled={rebooting}>
          <Power size={14} />
          {rebooting ? 'Rebooting...' : 'Reboot Router'}
        </button>
        <button class="flex items-center gap-2 px-4 py-2 rounded-xl bg-[var(--color-surface-700)] text-sm font-medium text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] hover:bg-[var(--color-surface-600)] transition-colors"
          onclick={() => logout()}>
          <LogOut size={14} /> Sign Out
        </button>
      </div>
    </div>

  <!-- =================== PLUGINS TAB =================== -->
  {:else if activeTab === 'plugins'}
    <div class="card overflow-hidden">
      <div class="px-5 py-4 border-b border-[var(--color-border)]">
        <h2 class="text-xs text-[var(--color-text-muted)] uppercase tracking-widest">Active Plugins</h2>
      </div>
      {#each plugins as plugin, i}
        <div class="flex items-center justify-between px-5 py-3 {i < plugins.length - 1 ? 'border-b border-[var(--color-border)]' : ''}">
          <div class="flex items-center gap-3">
            <div class="w-8 h-8 rounded-lg bg-[var(--color-accent-muted)] text-[var(--color-accent-light)] flex items-center justify-center flex-shrink-0">
              <Package size={14} />
            </div>
            <div>
              <span class="text-sm font-medium text-[var(--color-text-primary)]">{plugin.name}</span>
              <div class="text-[11px] text-[var(--color-text-muted)]">{plugin.description}</div>
            </div>
          </div>
          <span class="text-[11px] font-mono text-[var(--color-text-muted)] bg-[var(--color-surface-700)] px-2 py-0.5 rounded-lg">v{plugin.version}</span>
        </div>
      {:else}
        <div class="px-5 py-8 text-center text-[var(--color-text-muted)] text-sm">No plugins loaded</div>
      {/each}
    </div>

    <div class="card p-5">
      <div class="flex items-center gap-2 text-xs text-[var(--color-text-muted)] uppercase tracking-widest mb-3">
        <Info size={12} /> About
      </div>
      <div class="text-sm text-[var(--color-text-muted)]">
        Laubter v2 — OpenWrt router management interface.
      </div>
    </div>
  {/if}
</div>
