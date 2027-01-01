<script lang="ts">
  import { onMount } from 'svelte';
  import { api } from '#lib/api/client.ts';
  import { subscribe } from '#lib/stores/websocket.ts';
  import { ShieldCheck, ShieldOff, Search, Ban, Clock, Activity, Plus, Trash2, RefreshCw, Users, Pause, FileText, Globe, ArrowRightLeft } from '@lucide/svelte';
  import AdGuardCustomRules from '#lib/components/AdGuardCustomRules.svelte';
  import AdGuardBlockedServices from '#lib/components/AdGuardBlockedServices.svelte';
  import AdGuardClients from '#lib/components/AdGuardClients.svelte';
  import AdGuardRewrites from '#lib/components/AdGuardRewrites.svelte';
  import AdGuardDnsSettings from '#lib/components/AdGuardDnsSettings.svelte';
  import AdGuardProtection from '#lib/components/AdGuardProtection.svelte';

  type Tab = 'dashboard' | 'filters' | 'querylog' | 'rules' | 'services' | 'clients' | 'rewrites' | 'dns' | 'protection';
  let activeTab = $state<Tab>('dashboard');
  let loading = $state(true);
  let logSearch = $state('');

  let status = $state<Record<string, unknown>>({});
  // AGH /filtering/status returns both `filters` (blocklists) and
  // `whitelist_filters` (allowlist subscriptions). We expose both.
  type FilterRow = { name: string; url: string; enabled: boolean; rules_count: number; last_updated: string };
  let filtering = $state<{ enabled?: boolean; filters?: FilterRow[]; whitelist_filters?: FilterRow[] }>({});
  let querylog = $state<{ data?: Record<string, unknown>[] }>({ data: [] });

  const liveStats = subscribe<Record<string, unknown>>('dns:stats');
  let restStats = $state<Record<string, unknown>>({});
  const stats = $derived($liveStats ?? restStats);

  // Add filter form — mode picks the target list (block vs allow).
  let showAddFilter = $state(false);
  let filterName = $state('');
  let filterUrl = $state('');
  let filterListKind = $state<'block' | 'allow'>('block');

  // Allowlist mutations mirror the existing blocklist endpoints with a
  // dedicated path; we keep both sets of UI helpers here for symmetry.
  async function addAllowlist() {
    if (!filterName || !filterUrl) return;
    await api('/api/dns/allowlist', { method: 'POST', body: JSON.stringify({ name: filterName, url: filterUrl }) });
    filterName = ''; filterUrl = ''; showAddFilter = false;
    await loadAll();
  }
  async function removeAllowlist(url: string) {
    await api('/api/dns/allowlist', { method: 'DELETE', body: JSON.stringify({ url }) });
    await loadAll();
  }
  async function toggleAllowlist(url: string, enabled: boolean) {
    await api('/api/dns/allowlist/toggle', { method: 'POST', body: JSON.stringify({ url, enabled: !enabled }) });
    await loadAll();
  }

  // Maintenance ops — exposed as a toolbar at the top of the dashboard.
  let toolbarBusy = $state<string | null>(null);
  async function runOp(label: string, path: string, method: 'POST' | 'GET' = 'POST') {
    toolbarBusy = label;
    try {
      await api(path, { method });
    } catch (e) {
      alert(`${label} failed: ${e instanceof Error ? e.message : e}`);
    } finally {
      toolbarBusy = null;
      // Refresh dashboard data after an op that changes state.
      if (path.includes('/clear') || path.includes('/reset') || path.includes('/refresh')) await loadAll();
    }
  }

  // Domain test (`check_host`) — quick "what would AGH do for example.com?" tool.
  let checkDomain = $state('');
  let checkResult = $state<Record<string, unknown> | null>(null);
  let checkBusy = $state(false);
  async function runCheck() {
    const d = checkDomain.trim();
    if (!d) return;
    checkBusy = true;
    checkResult = null;
    try {
      checkResult = await api<Record<string, unknown>>(`/api/dns/check-host?name=${encodeURIComponent(d)}`);
    } catch (e) {
      checkResult = { error: e instanceof Error ? e.message : String(e) };
    } finally {
      checkBusy = false;
    }
  }

  // Local DNS resolution
  let localDns = $state(false);
  let localDnsLoading = $state(false);
  let localDomain = $state('lan');

  // ip → display name. Built from OpenWRT DHCP leases + dhcp.hosts (static
  // assignments) + AGH's own auto_clients (which may know names from rDNS or
  // its DHCP integration). Used to render "homeassistant" instead of
  // "192.168.50.50" in top-clients lists, query log, and client filters.
  let nameMap = $state(new Map<string, string>());

  function ipName(ip: string | undefined): string {
    if (!ip) return '—';
    return nameMap.get(ip) ?? ip;
  }

  async function loadNames() {
    type Lease = { mac: string; ip: string; hostname?: string };
    type StaticHost = { mac?: string | string[]; ip?: string; name?: string };
    type AghClients = { auto_clients?: { ip: string; name?: string }[]; clients?: { name: string; ids: string[] }[] };

    const [leases, hosts, aghClients] = await Promise.all([
      api<Lease[]>('/api/dhcp/leases').catch(() => [] as Lease[]),
      api<StaticHost[]>('/api/dhcp/hosts').catch(() => [] as StaticHost[]),
      api<AghClients>('/api/dns/clients').catch(() => ({} as AghClients)),
    ]);

    const m = new Map<string, string>();
    // OpenWRT static hosts win first (most-curated source), then leases (which
    // can have stale or auto-generated names), then AGH auto_clients (rDNS).
    for (const h of hosts) {
      if (!h.name) continue;
      if (h.ip) m.set(h.ip, h.name);
    }
    for (const l of leases) {
      if (l.hostname && l.ip && !m.has(l.ip)) m.set(l.ip, l.hostname);
    }
    for (const c of aghClients.auto_clients ?? []) {
      if (c.ip && c.name && !m.has(c.ip)) m.set(c.ip, c.name);
    }
    // Persistent clients: their `name` covers all their `ids` (which can be IPs,
    // MACs, or hostnames). For IP-only entries, register them.
    for (const c of aghClients.clients ?? []) {
      for (const id of c.ids ?? []) {
        if (!m.has(id) && /^\d+\.\d+\.\d+\.\d+$/.test(id)) m.set(id, c.name);
      }
    }
    nameMap = m;
  }

  async function loadLocalDns() {
    const res = await api<{ enabled: boolean; domain: string }>('/api/dns/local-dns').catch(() => ({ enabled: false, domain: 'lan' }));
    localDns = res.enabled;
    localDomain = res.domain || 'lan';
  }

  async function toggleLocalDns() {
    localDnsLoading = true;
    const newVal = !localDns;
    await api('/api/dns/local-dns', { method: 'POST', body: JSON.stringify({ enabled: newVal }) });
    localDns = newVal;
    localDnsLoading = false;
  }

  async function loadAll() {
    loading = true;
    const [s, st, f, ql] = await Promise.all([
      api('/api/dns/status').catch(() => ({})),
      api('/api/dns/stats').catch(() => ({})),
      api('/api/dns/filtering').catch(() => ({})),
      api('/api/dns/querylog').catch(() => ({ data: [] })),
      loadLocalDns(),
      loadNames(),
    ]);
    status = s as Record<string, unknown>;
    restStats = st as Record<string, unknown>;
    filtering = f as typeof filtering;
    querylog = ql as typeof querylog;
    loading = false;
  }

  async function toggleProtection() {
    const enabled = !(status.protection_enabled ?? true);
    await api('/api/dns/protection', { method: 'POST', body: JSON.stringify({ enabled }) });
    status.protection_enabled = enabled;
  }

  // Pause protection for a duration. AGH auto-re-enables after the timeout.
  let pauseMenuOpen = $state(false);
  async function pauseProtection(minutes: number) {
    pauseMenuOpen = false;
    await api('/api/dns/protection/pause', { method: 'POST', body: JSON.stringify({ minutes }) });
    status.protection_enabled = false;
    // Refresh after the timeout to flip the UI back.
    setTimeout(loadAll, minutes * 60_000 + 2000);
  }

  async function toggleFiltering() {
    const enabled = !filtering.enabled;
    await api('/api/dns/filtering/toggle', { method: 'POST', body: JSON.stringify({ enabled }) });
    filtering.enabled = enabled;
  }

  async function addFilter() {
    if (!filterName || !filterUrl) return;
    const path = filterListKind === 'allow' ? '/api/dns/allowlist' : '/api/dns/filters';
    await api(path, { method: 'POST', body: JSON.stringify({ name: filterName, url: filterUrl }) });
    filterName = ''; filterUrl = ''; showAddFilter = false;
    await loadAll();
  }

  async function removeFilter(url: string) {
    await api('/api/dns/filters', { method: 'DELETE', body: JSON.stringify({ url }) });
    await loadAll();
  }

  async function toggleFilter(url: string, enabled: boolean) {
    await api('/api/dns/filters/toggle', { method: 'POST', body: JSON.stringify({ url, enabled: !enabled }) });
    await loadAll();
  }

  function getTopDomains(s: Record<string, unknown>, key: string): { domain: string; count: number }[] {
    const arr = s[key] as Record<string, number>[] | undefined;
    if (!arr) return [];
    return arr.flatMap(obj => Object.entries(obj).map(([domain, count]) => ({ domain, count }))).slice(0, 15);
  }

  function formatNum(n: unknown): string {
    const v = Number(n) || 0;
    if (v >= 1e6) return (v / 1e6).toFixed(1) + 'M';
    if (v >= 1e3) return (v / 1e3).toFixed(1) + 'K';
    return String(v);
  }

  function formatTime(ts: string): string {
    try { return new Date(ts).toLocaleTimeString(); } catch { return ts; }
  }

  // Query log filters: free-text search + dropdown for a specific client.
  let logClient = $state<string>('');
  const filteredLog = $derived.by(() => {
    const data = querylog.data ?? [];
    return data.filter((e: any) => {
      if (logClient && e.client !== logClient) return false;
      if (logSearch.trim()) {
        const q = logSearch.toLowerCase();
        if (!(e.question?.name?.toLowerCase().includes(q) || (e.client ?? '').toLowerCase().includes(q))) return false;
      }
      return true;
    });
  });

  // Distinct clients seen in current log buffer — used for the client filter dropdown.
  const logClientList = $derived.by(() => {
    const set = new Set<string>();
    for (const e of querylog.data ?? []) if ((e as any).client) set.add((e as any).client);
    return Array.from(set).sort();
  });

  const btn = 'px-3 py-1.5 rounded-lg text-sm font-medium transition-colors';
  const btnPrimary = `${btn} bg-[var(--color-accent)] text-white hover:bg-[var(--color-accent-light)]`;
  const btnSecondary = `${btn} bg-[var(--color-surface-600)] text-white hover:bg-[var(--color-surface-500)]`;
  const input = 'w-full px-3 py-2 bg-[var(--color-surface-700)] border border-[var(--color-border)] rounded-lg text-sm text-[var(--color-text-primary)] outline-none focus:border-[var(--color-accent)]';
  const label = 'block text-[12px] text-[var(--color-text-muted)] mb-1.5 font-medium';

  onMount(loadAll);
</script>

<div class="page-enter space-y-6">
  <div class="flex items-center justify-between">
    <h1 class="text-2xl font-semibold text-[var(--color-text-primary)]">AdGuard Home</h1>
    <button class={btnSecondary} onclick={loadAll}><RefreshCw size={14} class="inline -mt-0.5 {loading ? 'animate-spin' : ''}" /> Refresh</button>
  </div>

  <!-- Tabs -->
  <div class="flex gap-1 p-1 rounded-xl bg-[var(--color-surface-800)] border border-[var(--color-border)] overflow-x-auto">
    {#each [
      { id: 'dashboard', label: 'Dashboard' },
      { id: 'querylog', label: 'Query Log' },
      { id: 'filters', label: 'Filters', count: filtering.filters?.length },
      { id: 'rules', label: 'Custom Rules' },
      { id: 'services', label: 'Blocked Services' },
      { id: 'protection', label: 'Protection' },
      { id: 'clients', label: 'Clients' },
      { id: 'rewrites', label: 'Rewrites' },
      { id: 'dns', label: 'DNS Settings' },
    ] as tab}
      <button class="px-4 py-1.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap
        {activeTab === tab.id ? 'bg-[var(--color-accent)]/12 text-[var(--color-accent-light)]' : 'text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]'}"
        onclick={() => activeTab = tab.id as Tab}>
        {tab.label}
        {#if tab.count}<span class="ml-1 text-[11px] opacity-60">{tab.count}</span>{/if}
      </button>
    {/each}
  </div>

  <!-- =================== DASHBOARD =================== -->
  {#if activeTab === 'dashboard'}
    <!-- Protection toggle + stat cards -->
    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
      <!-- Protection status -->
      <div class="card p-5"
        style="background: linear-gradient(135deg, var(--color-surface-800) 60%, {status.protection_enabled ? 'rgba(48, 209, 88, 0.06)' : 'rgba(255, 69, 58, 0.06)'}); {status.protection_enabled ? 'box-shadow: 0 0 20px rgba(48,209,88,0.08)' : ''}">
        <div class="flex items-center justify-between mb-3">
          <div class="flex items-center gap-2">
            {#if status.protection_enabled}<ShieldCheck size={18} class="text-[var(--color-success)]" />{:else}<ShieldOff size={18} class="text-[var(--color-danger)]" />{/if}
            <span class="text-sm font-semibold text-[var(--color-text-primary)]">Protection</span>
          </div>
          <button class="w-10 h-5 rounded-full transition-colors relative {status.protection_enabled ? 'bg-[rgba(34,197,94,0.3)]' : 'bg-[var(--color-surface-600)]'}"
            onclick={toggleProtection}>
            <span class="absolute top-0.5 w-4 h-4 rounded-full transition-all {status.protection_enabled ? 'left-5 bg-[var(--color-success)]' : 'left-0.5 bg-[var(--color-text-muted)]'}"></span>
          </button>
        </div>
        <div class="flex items-baseline justify-between">
          <div class="text-2xl font-extrabold {status.protection_enabled ? 'text-[var(--color-success)]' : 'text-[var(--color-danger)]'}">{status.protection_enabled ? 'Active' : 'Off'}</div>
          {#if status.protection_enabled}
            <!-- Pause-protection dropdown — uses AGH's timed-disable so it auto-resumes -->
            <div class="relative">
              <button class="text-[11px] text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] flex items-center gap-1"
                onclick={() => pauseMenuOpen = !pauseMenuOpen}>
                <Pause size={11} /> Pause
              </button>
              {#if pauseMenuOpen}
                <div class="absolute right-0 top-5 z-20 card overflow-hidden text-xs whitespace-nowrap min-w-[120px] shadow-xl">
                  {#each [{ m: 5, l: '5 min' }, { m: 15, l: '15 min' }, { m: 30, l: '30 min' }, { m: 60, l: '1 hour' }, { m: 8 * 60, l: '8 hours' }] as opt}
                    <button class="block w-full text-left px-3 py-1.5 hover:bg-white/[0.04]"
                      onclick={() => pauseProtection(opt.m)}>{opt.l}</button>
                  {/each}
                </div>
              {/if}
            </div>
          {/if}
        </div>
      </div>

      <!-- Local DNS resolution -->
      <div class="card p-5"
        style="background: linear-gradient(135deg, var(--color-surface-800) 60%, {localDns ? 'rgba(0, 111, 255, 0.06)' : 'rgba(255, 69, 58, 0.04)'})">
        <div class="flex items-center justify-between mb-3">
          <span class="text-sm font-semibold text-[var(--color-text-primary)]">Local DNS</span>
          <button class="w-10 h-5 rounded-full transition-colors relative cursor-pointer {localDns ? 'bg-[rgba(0,111,255,0.3)]' : 'bg-[var(--color-surface-600)]'} {localDnsLoading ? 'opacity-50' : ''}"
            onclick={toggleLocalDns}>
            <span class="absolute top-0.5 w-4 h-4 rounded-full transition-all {localDns ? 'left-5 bg-[var(--color-accent)]' : 'left-0.5 bg-[var(--color-text-muted)]'}"></span>
          </button>
        </div>
        <div class="text-xs {localDns ? 'text-[var(--color-accent-light)]' : 'text-[var(--color-danger)]'}">
          {#if localDnsLoading}
            Applying...
          {:else if localDns}
            .{localDomain} hostnames resolve (router.{localDomain}, etc.)
          {:else}
            Off — .{localDomain} hostnames won't resolve
          {/if}
        </div>
      </div>

      <div class="card p-5" style="background: linear-gradient(135deg, var(--color-surface-800) 60%, rgba(0, 111, 255, 0.06))">
        <div class="flex items-center gap-2 text-sm text-[var(--color-text-muted)] mb-2"><Search size={15} /> Total Queries</div>
        <div class="text-2xl font-extrabold text-[var(--color-text-primary)] font-mono">{formatNum(stats.num_dns_queries)}</div>
        <div class="text-[11px] text-[var(--color-text-muted)]">Last 24 hours</div>
      </div>

      <div class="card p-5" style="background: linear-gradient(135deg, var(--color-surface-800) 60%, rgba(255, 69, 58, 0.06))">
        <div class="flex items-center gap-2 text-sm text-[var(--color-text-muted)] mb-2"><Ban size={15} /> Blocked</div>
        <div class="text-2xl font-extrabold text-[var(--color-danger)] font-mono">{formatNum(stats.num_blocked_filtering)}</div>
        <div class="text-[11px] text-[var(--color-text-muted)]">{stats.num_dns_queries ? ((Number(stats.num_blocked_filtering) / Number(stats.num_dns_queries)) * 100).toFixed(1) : '0'}% of queries</div>
      </div>

      <div class="card p-5" style="background: linear-gradient(135deg, var(--color-surface-800) 60%, rgba(0, 111, 255, 0.06))">
        <div class="flex items-center gap-2 text-sm text-[var(--color-text-muted)] mb-2"><Clock size={15} /> Avg Response</div>
        <div class="text-2xl font-extrabold text-[var(--color-text-primary)] font-mono">{Number(stats.avg_processing_time ?? 0).toFixed(1) || '0'} ms</div>
        <div class="text-[11px] text-[var(--color-text-muted)]">Processing time</div>
      </div>
    </div>

    <!-- Tools — domain test + maintenance ops.
         The check-host tool is AGH's best built-in debugger: shows which
         filter list (and rule) matched a given domain and what AGH would
         resolve it to. Maintenance buttons cover the operational ops that
         AGH exposes but we previously had no UI for. -->
    <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <div class="card p-4 space-y-3">
        <div class="flex items-center justify-between">
          <h2 class="text-sm font-semibold">Domain test</h2>
          <span class="text-[11px] text-[var(--color-text-muted)]">What would AGH do with this domain?</span>
        </div>
        <div class="flex gap-2">
          <input type="text" bind:value={checkDomain} placeholder="example.com"
            onkeydown={(e) => e.key === 'Enter' && runCheck()}
            class="{input} font-mono text-xs" />
          <button class={btnPrimary} onclick={runCheck} disabled={checkBusy || !checkDomain.trim()}>
            {checkBusy ? '…' : 'Check'}
          </button>
        </div>
        {#if checkResult}
          {@const reason = (checkResult.reason as string) ?? ''}
          {@const blocked = /Filtered|Blocked/.test(reason)}
          <div class="text-xs space-y-1 font-mono">
            <div class="flex items-center gap-2">
              <span class="px-1.5 py-0.5 rounded text-[10px] font-semibold
                {blocked ? 'bg-[rgba(239,68,68,0.15)] text-[var(--color-danger)]' : 'bg-[rgba(34,197,94,0.15)] text-[var(--color-success)]'}">
                {blocked ? 'Blocked' : reason || 'Allowed'}
              </span>
              {#if checkResult.filter_id !== undefined}
                <span class="text-[var(--color-text-muted)]">filter #{checkResult.filter_id}</span>
              {/if}
            </div>
            {#if checkResult.rule}<div class="text-[var(--color-text-secondary)] truncate">rule: {checkResult.rule}</div>{/if}
            {#if checkResult.error}<div class="text-[var(--color-danger)]">{String(checkResult.error)}</div>{/if}
          </div>
        {/if}
      </div>

      <div class="card p-4 space-y-3">
        <h2 class="text-sm font-semibold">Maintenance</h2>
        <div class="grid grid-cols-2 gap-2">
          <button class={btnSecondary} disabled={!!toolbarBusy}
            onclick={() => runOp('Refresh blocklists', '/api/dns/filters/refresh')}>
            <RefreshCw size={12} class="inline -mt-0.5 {toolbarBusy === 'Refresh blocklists' ? 'animate-spin' : ''}" /> Refresh blocklists
          </button>
          <button class={btnSecondary} disabled={!!toolbarBusy}
            onclick={() => runOp('Clear DNS cache', '/api/dns/cache/clear')}>
            Clear DNS cache
          </button>
          <button class={btnSecondary} disabled={!!toolbarBusy}
            onclick={() => confirm('Wipe rolling stats counters?') && runOp('Reset stats', '/api/dns/stats/reset')}>
            Reset stats
          </button>
          <button class={btnSecondary} disabled={!!toolbarBusy}
            onclick={() => confirm('Clear the entire query log?') && runOp('Clear query log', '/api/dns/querylog/clear')}>
            Clear query log
          </button>
        </div>
      </div>
    </div>

    <!-- Top domains -->
    <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <!-- Top queried -->
      <div class="card overflow-hidden">
        <div class="px-5 py-3 border-b border-[var(--color-border)]" style="background: linear-gradient(135deg, var(--color-surface-800) 60%, rgba(0, 111, 255, 0.06))">
          <h2 class="text-sm font-semibold text-[var(--color-text-primary)]">Top Queried Domains</h2>
        </div>
        {#each getTopDomains(stats, 'top_queried_domains') as item, i}
          <div class="flex items-center justify-between px-5 py-2 border-b border-[var(--color-border)]/30 hover:bg-white/[0.02]">
            <span class="text-xs text-[var(--color-text-secondary)] font-mono truncate">{item.domain}</span>
            <span class="text-xs text-[var(--color-text-muted)] font-mono ml-2 flex-shrink-0">{formatNum(item.count)}</span>
          </div>
        {:else}
          <div class="py-8 text-center text-[var(--color-text-muted)] text-sm">No data</div>
        {/each}
      </div>

      <!-- Top blocked -->
      <div class="card overflow-hidden">
        <div class="px-5 py-3 border-b border-[var(--color-border)]" style="background: linear-gradient(135deg, var(--color-surface-800) 60%, rgba(255, 69, 58, 0.06))">
          <h2 class="text-sm font-semibold text-[var(--color-text-primary)]">Top Blocked Domains</h2>
        </div>
        {#each getTopDomains(stats, 'top_blocked_domains') as item, i}
          <div class="flex items-center justify-between px-5 py-2 border-b border-[var(--color-border)]/30 hover:bg-white/[0.02]">
            <span class="text-xs text-[var(--color-danger)] font-mono truncate">{item.domain}</span>
            <span class="text-xs text-[var(--color-text-muted)] font-mono ml-2 flex-shrink-0">{formatNum(item.count)}</span>
          </div>
        {:else}
          <div class="py-8 text-center text-[var(--color-text-muted)] text-sm">No data</div>
        {/each}
      </div>
    </div>

    <!-- Per-client breakdown — pulls top_clients from AGH stats (sorted by query count) -->
    <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <div class="card overflow-hidden">
        <div class="px-5 py-3 border-b border-[var(--color-border)] flex items-center gap-2"
          style="background: linear-gradient(135deg, var(--color-surface-800) 60%, rgba(99, 102, 241, 0.06))">
          <Users size={14} class="text-[var(--color-text-secondary)]" />
          <h2 class="text-sm font-semibold text-[var(--color-text-primary)]">Top Clients (queries)</h2>
        </div>
        {#each getTopDomains(stats, 'top_clients') as item}
          {@const name = nameMap.get(item.domain)}
          <button class="w-full text-left flex items-center justify-between px-5 py-2 border-b border-[var(--color-border)]/30 hover:bg-white/[0.02]"
            onclick={() => { logClient = item.domain; activeTab = 'querylog'; }}>
            <span class="text-xs truncate flex-1 min-w-0">
              {#if name}
                <span class="text-[var(--color-text-primary)]">{name}</span>
                <span class="text-[var(--color-text-muted)] font-mono ml-1.5 text-[10px]">{item.domain}</span>
              {:else}
                <span class="text-[var(--color-text-secondary)] font-mono">{item.domain}</span>
              {/if}
            </span>
            <span class="text-xs text-[var(--color-text-muted)] font-mono ml-2 flex-shrink-0">{formatNum(item.count)}</span>
          </button>
        {:else}
          <div class="py-8 text-center text-[var(--color-text-muted)] text-sm">No data</div>
        {/each}
      </div>

      <!-- Most-blocked clients — clients ordered by # of blocked queries -->
      <div class="card overflow-hidden">
        <div class="px-5 py-3 border-b border-[var(--color-border)] flex items-center gap-2"
          style="background: linear-gradient(135deg, var(--color-surface-800) 60%, rgba(239, 68, 68, 0.06))">
          <Ban size={14} class="text-[var(--color-danger)]" />
          <h2 class="text-sm font-semibold text-[var(--color-text-primary)]">Top Clients (blocked)</h2>
        </div>
        {#each getTopDomains(stats, 'top_clients_blocked') as item}
          {@const name = nameMap.get(item.domain)}
          <button class="w-full text-left flex items-center justify-between px-5 py-2 border-b border-[var(--color-border)]/30 hover:bg-white/[0.02]"
            onclick={() => { logClient = item.domain; activeTab = 'querylog'; }}>
            <span class="text-xs truncate flex-1 min-w-0">
              {#if name}
                <span class="text-[var(--color-text-primary)]">{name}</span>
                <span class="text-[var(--color-text-muted)] font-mono ml-1.5 text-[10px]">{item.domain}</span>
              {:else}
                <span class="text-[var(--color-text-secondary)] font-mono">{item.domain}</span>
              {/if}
            </span>
            <span class="text-xs text-[var(--color-danger)] font-mono ml-2 flex-shrink-0">{formatNum(item.count)}</span>
          </button>
        {:else}
          <div class="py-8 text-center text-[var(--color-text-muted)] text-sm">No data</div>
        {/each}
      </div>
    </div>

  <!-- =================== FILTERS =================== -->
  {:else if activeTab === 'filters'}
    {#snippet filterTable(rows: FilterRow[], kind: 'block' | 'allow')}
      <div class="overflow-x-auto">
        <table class="w-full text-sm min-w-[500px]">
          <thead>
            <tr class="border-b border-[var(--color-border)]">
              <th class="text-left px-4 py-2.5 text-[11px] font-semibold text-[var(--color-text-muted)] uppercase">Name</th>
              <th class="text-left px-4 py-2.5 text-[11px] font-semibold text-[var(--color-text-muted)] uppercase">Rules</th>
              <th class="text-left px-4 py-2.5 text-[11px] font-semibold text-[var(--color-text-muted)] uppercase">Updated</th>
              <th class="text-left px-4 py-2.5 text-[11px] font-semibold text-[var(--color-text-muted)] uppercase">Status</th>
              <th class="w-16"></th>
            </tr>
          </thead>
          <tbody>
            {#each rows as filter}
              <tr class="border-b border-[var(--color-border)]/50 hover:bg-white/[0.02]" class:opacity-40={!filter.enabled}>
                <td class="px-4 py-2.5">
                  <div class="font-medium text-[var(--color-text-primary)]">{filter.name}</div>
                  <div class="text-[10px] text-[var(--color-text-muted)] font-mono truncate max-w-[300px]">{filter.url}</div>
                </td>
                <td class="px-4 py-2.5 font-mono text-xs text-[var(--color-text-secondary)]">{filter.rules_count?.toLocaleString()}</td>
                <td class="px-4 py-2.5 text-xs text-[var(--color-text-muted)]">{filter.last_updated ? formatTime(filter.last_updated) : '—'}</td>
                <td class="px-4 py-2.5">
                  <button class="w-8 h-4 rounded-full transition-colors relative {filter.enabled ? 'bg-[rgba(34,197,94,0.3)]' : 'bg-[var(--color-surface-600)]'}"
                    onclick={() => kind === 'allow' ? toggleAllowlist(filter.url, filter.enabled) : toggleFilter(filter.url, filter.enabled)}>
                    <span class="absolute top-0.5 w-3 h-3 rounded-full transition-all {filter.enabled ? 'left-4 bg-[var(--color-success)]' : 'left-0.5 bg-[var(--color-text-muted)]'}"></span>
                  </button>
                </td>
                <td class="px-4 py-2.5 text-right">
                  <button class="p-1 text-[var(--color-text-muted)] hover:text-[var(--color-danger)]"
                    onclick={() => kind === 'allow' ? removeAllowlist(filter.url) : removeFilter(filter.url)}><Trash2 size={13} /></button>
                </td>
              </tr>
            {:else}
              <tr><td colspan="5" class="py-8 text-center text-[var(--color-text-muted)] text-sm">No {kind === 'allow' ? 'allowlists' : 'blocklists'} configured</td></tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/snippet}

    <div class="space-y-4">
      <!-- Master filtering toggle + add + refresh -->
      <div class="card p-4 flex flex-wrap items-center gap-3">
        <div class="flex items-center gap-2">
          <span class="text-sm font-semibold">Filtering</span>
          <button class="w-8 h-4 rounded-full transition-colors relative {filtering.enabled ? 'bg-[rgba(34,197,94,0.3)]' : 'bg-[var(--color-surface-600)]'}"
            onclick={toggleFiltering}>
            <span class="absolute top-0.5 w-3 h-3 rounded-full transition-all {filtering.enabled ? 'left-4 bg-[var(--color-success)]' : 'left-0.5 bg-[var(--color-text-muted)]'}"></span>
          </button>
        </div>
        <span class="text-xs text-[var(--color-text-muted)] flex-1">
          {(filtering.filters ?? []).length} blocklists · {(filtering.whitelist_filters ?? []).length} allowlists
        </span>
        <button class={btnSecondary} onclick={() => runOp('Refresh blocklists', '/api/dns/filters/refresh')} disabled={toolbarBusy === 'Refresh blocklists'}>
          <RefreshCw size={13} class="inline -mt-0.5 {toolbarBusy === 'Refresh blocklists' ? 'animate-spin' : ''}" /> Refresh now
        </button>
        <button class={btnPrimary} onclick={() => { filterListKind = 'block'; showAddFilter = true; }}>
          <Plus size={13} class="inline -mt-0.5" /> Add filter
        </button>
      </div>

      {#if showAddFilter}
        <div class="card p-4">
          <div class="flex gap-2 mb-3 text-xs">
            {#each [{ k: 'block' as const, label: 'Blocklist' }, { k: 'allow' as const, label: 'Allowlist' }] as opt}
              <button class="px-3 py-1.5 rounded-lg
                {filterListKind === opt.k ? 'bg-[var(--color-accent)]/12 text-[var(--color-accent-light)]' : 'bg-[var(--color-surface-700)] text-[var(--color-text-muted)]'}"
                onclick={() => filterListKind = opt.k}>{opt.label}</button>
            {/each}
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><label class={label}>Name</label><input class={input} bind:value={filterName} placeholder="e.g. EasyList" /></div>
            <div><label class={label}>URL</label><input class="{input} font-mono text-xs" bind:value={filterUrl} placeholder="https://..." /></div>
          </div>
          <div class="flex justify-end gap-2 mt-3">
            <button class={btnSecondary} onclick={() => showAddFilter = false}>Cancel</button>
            <button class={btnPrimary} onclick={addFilter}>Add to {filterListKind}list</button>
          </div>
        </div>
      {/if}

      <!-- Blocklists -->
      <div class="card overflow-hidden">
        <div class="px-5 py-3 border-b border-[var(--color-border)]">
          <h3 class="text-sm font-semibold">Blocklists</h3>
          <p class="text-[11px] text-[var(--color-text-muted)]">Subscribed sources of block rules.</p>
        </div>
        {@render filterTable(filtering.filters ?? [], 'block')}
      </div>

      <!-- Allowlists -->
      <div class="card overflow-hidden">
        <div class="px-5 py-3 border-b border-[var(--color-border)]">
          <h3 class="text-sm font-semibold">Allowlists</h3>
          <p class="text-[11px] text-[var(--color-text-muted)]">Subscribed sources of allow rules — overrides matching blocklist entries.</p>
        </div>
        {@render filterTable(filtering.whitelist_filters ?? [], 'allow')}
      </div>
    </div>

  <!-- =================== QUERY LOG =================== -->
  {:else if activeTab === 'querylog'}
    <div class="card overflow-hidden">
      <div class="flex flex-wrap items-center gap-3 px-5 py-3 border-b border-[var(--color-border)]">
        <Search size={15} class="text-[var(--color-text-muted)]" />
        <input type="text" bind:value={logSearch} placeholder="Search domain or client..." class="flex-1 min-w-[180px] bg-transparent border-none outline-none text-sm text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)]" />
        <select bind:value={logClient}
          class="px-2 py-1 rounded-lg bg-[var(--color-surface-700)] border border-[var(--color-border)] text-xs text-[var(--color-text-primary)] outline-none">
          <option value="">All clients</option>
          {#each logClientList as c}
            <option value={c}>{nameMap.get(c) ? `${nameMap.get(c)} (${c})` : c}</option>
          {/each}
        </select>
        <span class="text-xs text-[var(--color-text-muted)]">{filteredLog.length} entries</span>
      </div>

      <div class="overflow-x-auto" style="max-height: 600px; overflow-y: auto">
        <table class="w-full text-sm min-w-[600px]">
          <thead class="sticky top-0 bg-[var(--color-surface-800)]">
            <tr class="border-b border-[var(--color-border)]">
              <th class="text-left px-4 py-2 text-[11px] font-semibold text-[var(--color-text-muted)] uppercase">Time</th>
              <th class="text-left px-4 py-2 text-[11px] font-semibold text-[var(--color-text-muted)] uppercase">Domain</th>
              <th class="text-left px-4 py-2 text-[11px] font-semibold text-[var(--color-text-muted)] uppercase">Client</th>
              <th class="text-left px-4 py-2 text-[11px] font-semibold text-[var(--color-text-muted)] uppercase">Type</th>
              <th class="text-left px-4 py-2 text-[11px] font-semibold text-[var(--color-text-muted)] uppercase">Result</th>
            </tr>
          </thead>
          <tbody>
            {#each filteredLog as entry (entry)}
              {@const q = entry.question as { name?: string; type?: string } | undefined}
              {@const reason = (entry.reason as string) ?? ''}
              {@const blocked = reason.includes('Filtered') || reason.includes('Blocked')}
              <tr class="border-b border-[var(--color-border)]/30 hover:bg-white/[0.02] {blocked ? 'bg-[rgba(239,68,68,0.03)]' : ''}">
                <td class="px-4 py-1.5 text-[11px] text-[var(--color-text-muted)] whitespace-nowrap">{formatTime(entry.time as string)}</td>
                <td class="px-4 py-1.5 font-mono text-xs {blocked ? 'text-[var(--color-danger)]' : 'text-[var(--color-text-secondary)]'} truncate max-w-[250px]">{q?.name ?? '—'}</td>
                <td class="px-4 py-1.5 text-xs text-[var(--color-text-muted)]">
                  {#if entry.client && nameMap.get(entry.client as string)}
                    <span class="text-[var(--color-text-secondary)]">{nameMap.get(entry.client as string)}</span>
                    <span class="font-mono text-[10px] ml-1 opacity-60">{entry.client}</span>
                  {:else}
                    <span class="font-mono">{entry.client ?? '—'}</span>
                  {/if}
                </td>
                <td class="px-4 py-1.5 text-[11px] text-[var(--color-text-muted)]">{q?.type ?? '—'}</td>
                <td class="px-4 py-1.5">
                  <span class="text-[10px] font-semibold px-1.5 py-0.5 rounded-full
                    {blocked ? 'bg-[rgba(239,68,68,0.15)] text-[var(--color-danger)]' :
                     reason.includes('Rewrite') ? 'bg-[rgba(245,158,11,0.15)] text-[#f59e0b]' :
                     'bg-[rgba(34,197,94,0.15)] text-[var(--color-success)]'}">{blocked ? 'Blocked' : reason.includes('Rewrite') ? 'Rewritten' : 'Allowed'}</span>
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    </div>

  <!-- =================== CUSTOM RULES =================== -->
  {:else if activeTab === 'rules'}
    <AdGuardCustomRules />

  <!-- =================== BLOCKED SERVICES =================== -->
  {:else if activeTab === 'services'}
    <AdGuardBlockedServices />

  <!-- =================== CLIENTS =================== -->
  {:else if activeTab === 'clients'}
    <AdGuardClients />

  <!-- =================== REWRITES =================== -->
  {:else if activeTab === 'rewrites'}
    <AdGuardRewrites />

  <!-- =================== DNS SETTINGS =================== -->
  {:else if activeTab === 'dns'}
    <AdGuardDnsSettings />

  <!-- =================== PROTECTION =================== -->
  {:else if activeTab === 'protection'}
    <AdGuardProtection />
  {/if}
</div>
