<script lang="ts">
  import { onMount } from 'svelte';
  import { subscribe } from '#lib/stores/websocket.ts';
  import { api } from '#lib/api/client.ts';
  import ClusterCard from '#lib/components/ClusterCard.svelte';
  import { Clock, Users, Wifi, ShieldCheck, Network } from '@lucide/svelte';

  const metrics = subscribe<{
    cpu: number;
    cores: number[];
    memory: { total: number; used: number; percent: number; buffers: number; cached: number; free: number };
    uptime: number;
    load: number[];
    temp: number;
    conns: number;
    rxRate: number;
    txRate: number;
  }>('system:metrics');

  const conntrack = subscribe<{ count: number; max: number }>('firewall:conntrack');

  let board = $state<Record<string, unknown> | null>(null);
  let interfaces = $state<Record<string, unknown>[]>([]);
  let wifiClients = $state(0);
  let wiredClients = $state(0);
  let meshOnline = $state(0);
  let meshTotal = $state(0);
  let dnsStats = $state<{ num_dns_queries?: number; num_blocked_filtering?: number; dns_queries?: number[]; blocked_filtering?: number[] } | null>(null);

  onMount(async () => {
    const [b, leases, nodes, dns, ifaces] = await Promise.all([
      api('/api/system/board').catch(() => null),
      api<{ mac: string; ip: string; hostname: string }[]>('/api/dhcp/leases').catch(() => []),
      api<Record<string, unknown>[]>('/api/mesh/nodes').catch(() => []),
      api('/api/dns/stats').catch(() => null),
      api<Record<string, unknown>[]>('/api/network/interfaces').catch(() => [])
    ]);
    board = b as typeof board;
    // Count WiFi vs wired — rough heuristic: leases are WiFi, wired clients from traffic
    wifiClients = (leases as any[]).length;
    wiredClients = 0; // TODO: differentiate from traffic plugin
    if (Array.isArray(nodes)) {
      meshTotal = nodes.length;
      meshOnline = nodes.filter((n: any) => n.online === '1' || n.online === true).length;
    }
    dnsStats = dns as typeof dnsStats;
    interfaces = ifaces;
  });

  function formatUptime(s: number): string {
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (d > 0) return `${d}d ${h}h`;
    if (h > 0) return `${h}h`;
    return `${m}m`;
  }

  function formatBytes(b: number): string {
    if (b >= 1e9) return (b / 1e9).toFixed(1) + ' GB';
    if (b >= 1e6) return (b / 1e6).toFixed(0) + ' MB';
    return (b / 1e3).toFixed(0) + ' KB';
  }

  // SVG gauge helpers
  function makeArc(r: number, cx: number, cy: number, sweep = 240, start = 150): string {
    const s = (start * Math.PI) / 180;
    const e = ((start + sweep) * Math.PI) / 180;
    return `M ${cx + r * Math.cos(s)} ${cy + r * Math.sin(s)} A ${r} ${r} 0 1 1 ${cx + r * Math.cos(e)} ${cy + r * Math.sin(e)}`;
  }
  function arcLen(r: number, sweep = 240): number { return (sweep / 360) * 2 * Math.PI * r; }
  function arcOffset(len: number, pct: number): number { return len * (1 - Math.max(0, Math.min(100, pct)) / 100); }

  const GR = 58, GCX = 70, GCY = 70;
  const bgArc = makeArc(GR, GCX, GCY);
  const GLEN = arcLen(GR);

  // Per-core arcs (concentric rings)
  const coreColors = ['#006fff', '#06b6d4', '#8b5cf6', '#ec4899', '#f59e0b', '#22c55e', '#ef4444', '#64748b'];

  function cpuColor(pct: number): string {
    if (pct > 85) return 'var(--color-danger)';
    if (pct > 60) return 'var(--color-warning)';
    return 'var(--color-accent)';
  }

  function tempColor(t: number): string {
    if (t > 75) return 'var(--color-danger)';
    if (t > 60) return 'var(--color-warning)';
    if (t > 45) return '#f59e0b';
    return 'var(--color-success)';
  }

  function tempPercent(t: number): number {
    return Math.max(0, Math.min(100, ((t - 20) / 70) * 100));
  }

  function connColor(pct: number): string {
    if (pct > 80) return 'var(--color-danger)';
    if (pct > 50) return 'var(--color-warning)';
    return 'var(--color-accent)';
  }

  const cpu = $derived($metrics?.cpu ?? 0);
  const cores = $derived($metrics?.cores ?? []);
  const memPct = $derived($metrics?.memory?.percent ?? 0);
  const temp = $derived($metrics?.temp ?? 0);
  const connCount = $derived($conntrack?.count ?? 0);
  const connMax = $derived($conntrack?.max ?? 0);
  const connPct = $derived(connMax > 0 ? Math.min(100, (connCount / connMax) * 100) : 0);
  const totalClients = $derived(wifiClients + wiredClients);
</script>

<div class="page-enter space-y-6">
  <ClusterCard />

  <!-- Header -->
  <div class="flex items-center justify-between">
    <div>
      <h1 class="text-2xl font-semibold text-[var(--color-text-primary)] tracking-tight">{board?.hostname ?? 'Router'}</h1>
      <p class="text-sm text-[var(--color-text-muted)] mt-0.5">{board?.model ?? ''}</p>
    </div>
    <div class="flex items-center gap-5 text-sm">
      <div class="flex items-center gap-2 text-[var(--color-text-muted)]" title="Uptime">
        <Clock size={15} />
        <span class="font-mono font-medium text-[var(--color-text-primary)]">{formatUptime($metrics?.uptime ?? 0)}</span>
      </div>
      <div class="flex items-center gap-2 text-[var(--color-text-muted)]" title="Connected clients (WiFi + Wired)">
        <Users size={15} />
        <span class="font-mono font-medium text-[var(--color-text-primary)]">{totalClients}</span>
      </div>
      <div class="flex items-center gap-2 text-[var(--color-text-muted)]" title="AiMesh nodes online / total">
        <Network size={15} />
        <span class="font-mono font-medium text-[var(--color-success)]">{meshOnline}/{meshTotal}</span>
      </div>
    </div>
  </div>

  <!-- Gauge cards — same height, labels aligned at bottom -->
  <div class="grid grid-cols-2 lg:grid-cols-4 gap-4">

    <!-- CPU — multi-core concentric arcs -->
    <div class="card p-4 flex flex-col items-center justify-between h-[200px]">
      <svg viewBox="0 0 140 110" class="w-full max-w-[170px]">
        <!-- Background arc -->
        <path d={bgArc} fill="none" stroke="var(--color-surface-600)" stroke-width="10" stroke-linecap="round" />
        <!-- Per-core arcs (inner rings) -->
        {#each cores as coreVal, i}
          {@const cr = GR - (i + 1) * (cores.length > 4 ? 6 : 8)}
          {#if cr > 20}
            {@const cArc = makeArc(cr, GCX, GCY)}
            {@const cLen = arcLen(cr)}
            <path d={cArc} fill="none" stroke="var(--color-surface-700)" stroke-width="3" stroke-linecap="round" />
            <path d={cArc} fill="none" stroke={coreColors[i % coreColors.length]} stroke-width="3" stroke-linecap="round" opacity="0.7"
              class="gauge-arc" stroke-dasharray={cLen} stroke-dashoffset={arcOffset(cLen, coreVal)} />
          {/if}
        {/each}
        <!-- Main aggregate arc (outer) -->
        <path d={bgArc} fill="none" stroke={cpuColor(cpu)} stroke-width="10" stroke-linecap="round"
          class="gauge-arc" stroke-dasharray={GLEN} stroke-dashoffset={arcOffset(GLEN, cpu)} />
        <text x={GCX} y={GCY - 4} text-anchor="middle" fill="var(--color-text-primary)" font-size="28" font-weight="700" font-family="var(--font-mono)">{cpu}</text>
        <text x={GCX} y={GCY + 14} text-anchor="middle" fill="var(--color-text-muted)" font-size="11">%</text>
      </svg>
      <div class="text-center">
        <div class="text-xs text-[var(--color-text-muted)] uppercase tracking-widest">CPU</div>
        <div class="text-[10px] text-[var(--color-text-muted)] font-mono">{cores.length} cores</div>
      </div>
    </div>

    <!-- Memory — horizontal stacked bar (different from CPU gauge) -->
    <div class="card p-4 flex flex-col items-center justify-between h-[200px]">
      <div class="flex-1 flex flex-col items-center justify-center w-full px-2">
        <div class="text-3xl font-bold font-mono text-[var(--color-text-primary)] mb-1">{memPct}<span class="text-lg text-[var(--color-text-muted)]">%</span></div>
        <!-- Stacked bar: used / buffers / cached / free -->
        <div class="w-full h-4 bg-[var(--color-surface-700)] rounded-full overflow-hidden flex">
          <div class="h-full transition-all duration-700" style="width: {(($metrics?.memory?.used ?? 0) / ($metrics?.memory?.total ?? 1)) * 100}%; background: #a78bfa"></div>
          <div class="h-full transition-all duration-700" style="width: {(($metrics?.memory?.buffers ?? 0) / ($metrics?.memory?.total ?? 1)) * 100}%; background: #06b6d4; opacity: 0.6"></div>
          <div class="h-full transition-all duration-700" style="width: {(($metrics?.memory?.cached ?? 0) / ($metrics?.memory?.total ?? 1)) * 100}%; background: #22c55e; opacity: 0.4"></div>
        </div>
        <div class="flex items-center gap-3 mt-2 text-[9px] text-[var(--color-text-muted)]">
          <span class="flex items-center gap-1"><span class="w-2 h-2 rounded-sm bg-[#a78bfa]"></span> Used</span>
          <span class="flex items-center gap-1"><span class="w-2 h-2 rounded-sm bg-[#06b6d4] opacity-60"></span> Buf</span>
          <span class="flex items-center gap-1"><span class="w-2 h-2 rounded-sm bg-[#22c55e] opacity-40"></span> Cache</span>
        </div>
      </div>
      <div class="text-center">
        <div class="text-xs text-[var(--color-text-muted)] uppercase tracking-widest">Memory</div>
        <div class="text-[10px] text-[var(--color-text-muted)] font-mono">{formatBytes($metrics?.memory?.used ?? 0)} / {formatBytes($metrics?.memory?.total ?? 0)}</div>
      </div>
    </div>

    <!-- Temperature — SVG thermometer, centered in same viewBox -->
    <div class="card p-4 flex flex-col items-center justify-between h-[200px]">
      <svg viewBox="0 0 140 110" class="w-full max-w-[170px]">
        <rect x="60" y="6" width="10" height="68" rx="5" fill="var(--color-surface-600)" />
        <clipPath id="tube-clip"><rect x="60" y="6" width="10" height="68" rx="5" /></clipPath>
        <rect x="60" y={6 + 68 * (1 - tempPercent(temp) / 100)} width="10" height={68 * tempPercent(temp) / 100} fill={tempColor(temp)} clip-path="url(#tube-clip)" class="gauge-arc" />
        <circle cx="65" cy="84" r="12" fill={tempColor(temp)} opacity="0.9" />
        <circle cx="65" cy="84" r="16" fill={tempColor(temp)} opacity="0.1" />
        <text x="95" y="55" text-anchor="start" fill={tempColor(temp)} font-size="28" font-weight="700" font-family="var(--font-mono)">{temp.toFixed(0)}</text>
        <text x="95" y="72" text-anchor="start" fill="var(--color-text-muted)" font-size="11">&deg;C</text>
        <line x1="54" y1="74" x2="58" y2="74" stroke="var(--color-surface-500)" stroke-width="1" />
        <line x1="54" y1="50" x2="58" y2="50" stroke="var(--color-surface-500)" stroke-width="1" />
        <line x1="54" y1="26" x2="58" y2="26" stroke="var(--color-surface-500)" stroke-width="1" />
      </svg>
      <div class="text-center">
        <div class="text-xs text-[var(--color-text-muted)] uppercase tracking-widest">Temperature</div>
      </div>
    </div>

    <!-- Connections — simple progress bar -->
    <div class="card p-4 flex flex-col items-center justify-between h-[200px]">
      <div class="flex-1 flex flex-col items-center justify-center w-full px-2">
        <div class="text-3xl font-bold font-mono text-[var(--color-text-primary)] mb-1">{connCount.toLocaleString()}</div>
        <div class="w-full h-3 bg-[var(--color-surface-700)] rounded-full overflow-hidden">
          <div class="h-full rounded-full transition-all duration-700" style="width: {connPct}%; background: {connColor(connPct)}"></div>
        </div>
        <div class="text-[10px] text-[var(--color-text-muted)] font-mono mt-1.5">{connPct.toFixed(1)}% of {connMax.toLocaleString()}</div>
      </div>
      <div class="text-center">
        <div class="text-xs text-[var(--color-text-muted)] uppercase tracking-widest">Connections</div>
      </div>
    </div>
  </div>

  <!-- DNS stats with mini bar chart -->
  <div class="card p-5 card-hover">
    <div class="flex items-center justify-between mb-4">
      <div class="flex items-center gap-2">
        <ShieldCheck size={15} class="text-[var(--color-success)]" />
        <span class="text-xs text-[var(--color-text-muted)] uppercase tracking-widest">DNS Protection</span>
      </div>
      <span class="text-xs text-[var(--color-success)] font-medium">AdGuard Home Active</span>
    </div>
    <div class="grid grid-cols-1 lg:grid-cols-[auto_1fr] gap-6">
      <!-- Numbers -->
      <div class="flex flex-wrap gap-6">
        <div>
          <div class="text-2xl font-bold font-mono text-[var(--color-text-primary)]">{dnsStats?.num_dns_queries?.toLocaleString() ?? '—'}</div>
          <div class="text-[11px] text-[var(--color-text-muted)]">Queries (24h)</div>
        </div>
        <div>
          <div class="text-2xl font-bold font-mono text-[var(--color-danger)]">{dnsStats?.num_blocked_filtering?.toLocaleString() ?? '—'}</div>
          <div class="text-[11px] text-[var(--color-text-muted)]">Blocked</div>
        </div>
        {#if dnsStats?.num_dns_queries && dnsStats?.num_blocked_filtering}
          <div>
            <div class="text-2xl font-bold font-mono text-[var(--color-text-secondary)]">{((dnsStats.num_blocked_filtering / dnsStats.num_dns_queries) * 100).toFixed(1)}%</div>
            <div class="text-[11px] text-[var(--color-text-muted)]">Block Rate</div>
          </div>
        {/if}
      </div>
      <!-- Mini 24h bar chart (if dns_queries array available) -->
      {#if dnsStats?.dns_queries && dnsStats.dns_queries.length > 0}
        <div class="flex items-end gap-[2px] h-12">
          {#each dnsStats.dns_queries as val, i}
            {@const max = Math.max(...(dnsStats?.dns_queries ?? [1]))}
            {@const blocked = dnsStats?.blocked_filtering?.[i] ?? 0}
            <div class="flex-1 flex flex-col justify-end h-full gap-[1px]">
              <div class="rounded-t transition-all" style="height: {max > 0 ? (blocked / max) * 100 : 0}%; background: var(--color-danger); opacity: 0.6; min-height: {blocked > 0 ? '1px' : '0'}"></div>
              <div class="rounded-t transition-all" style="height: {max > 0 ? ((val - blocked) / max) * 100 : 0}%; background: var(--color-accent); opacity: 0.5; min-height: {val > 0 ? '1px' : '0'}"></div>
            </div>
          {/each}
        </div>
      {:else}
        <!-- Placeholder mini chart using queries/blocked ratio -->
        <div class="flex items-center justify-center h-12 text-[10px] text-[var(--color-text-muted)]">
          Hourly chart available from AdGuard stats API
        </div>
      {/if}
    </div>
  </div>

  <!-- System + Interfaces -->
  {#if board}
    <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <div class="card p-5">
        <h3 class="text-xs text-[var(--color-text-muted)] uppercase tracking-widest mb-3">System</h3>
        {#each [
          { l: 'Model', v: board.model },
          { l: 'Architecture', v: board.system },
          { l: 'Kernel', v: board.kernel },
          { l: 'Board', v: board.board_name },
        ] as row}
          <div class="flex justify-between py-2.5 border-b border-[var(--color-border)]">
            <span class="text-[13px] text-[var(--color-text-muted)]">{row.l}</span>
            <span class="text-[13px] text-[var(--color-text-primary)] font-mono">{row.v}</span>
          </div>
        {/each}
      </div>

      <div class="card p-5">
        <h3 class="text-xs text-[var(--color-text-muted)] uppercase tracking-widest mb-3">Interfaces</h3>
        {#each interfaces as iface}
          <div class="flex items-center justify-between py-2.5 border-b border-[var(--color-border)]">
            <div class="flex items-center gap-3">
              <span class="w-2 h-2 rounded-full {iface.up ? 'bg-[var(--color-success)] status-pulse' : 'bg-[var(--color-danger)]'}"></span>
              <span class="text-sm font-medium text-[var(--color-text-primary)]">{iface.interface}</span>
            </div>
            <span class="text-xs font-mono text-[var(--color-text-muted)]">{iface.proto}</span>
          </div>
        {/each}
      </div>
    </div>
  {/if}
</div>

<style>
  .gauge-arc {
    transition: stroke-dashoffset 0.8s cubic-bezier(0.4, 0, 0.2, 1), stroke 0.3s ease;
  }
</style>
