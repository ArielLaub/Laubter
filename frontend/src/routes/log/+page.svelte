<script lang="ts">
  import { onMount } from 'svelte';
  import { api } from '#lib/api/client.ts';
  import { Search, RefreshCw, ArrowDown } from '@lucide/svelte';

  let lines = $state<string[]>([]);
  let search = $state('');
  let loading = $state(true);
  let autoScroll = $state(true);
  let severity = $state<'all' | 'error' | 'warning' | 'info'>('all');
  let logEl = $state<HTMLDivElement | null>(null);

  const filtered = $derived.by(() => {
    let list = lines;
    // Severity filter
    if (severity === 'error') list = list.filter(l => /\.err |\.crit |\.alert |\.emerg /i.test(l));
    else if (severity === 'warning') list = list.filter(l => /\.warn /i.test(l));
    else if (severity === 'info') list = list.filter(l => /\.info |\.notice /i.test(l));
    // Text search
    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter(l => l.toLowerCase().includes(q));
    }
    return list;
  });

  function exportLog() {
    const text = filtered.join('\n');
    const blob = new Blob([text], { type: 'text/plain' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `router-log-${new Date().toISOString().slice(0, 10)}.txt`;
    a.click();
  }

  // Color-code log levels
  function lineClass(line: string): string {
    if (line.includes('.err ') || line.includes('.crit ') || line.includes('error')) return 'text-[var(--color-danger)]';
    if (line.includes('.warn ')) return 'text-[var(--color-warning)]';
    if (line.includes('.notice ') || line.includes('.info ')) return 'text-[var(--color-text-secondary)]';
    return 'text-[var(--color-text-muted)]';
  }

  // Extract timestamp for display
  function parseTimestamp(line: string): { time: string; rest: string } {
    // OpenWrt log format: "Mon Apr 24 22:30:01 2026 daemon.info ..."
    const match = line.match(/^(\w+ \w+ \d+ \d+:\d+:\d+ \d+) (.+)$/);
    if (match) return { time: match[1], rest: match[2] };
    return { time: '', rest: line };
  }

  async function loadLog() {
    loading = true;
    lines = await api<string[]>('/api/system/log').catch(() => []);
    loading = false;
    if (autoScroll && logEl) {
      requestAnimationFrame(() => logEl?.scrollTo(0, logEl.scrollHeight));
    }
  }

  onMount(() => {
    loadLog();
    // Auto-refresh every 5 seconds
    const timer = setInterval(loadLog, 5000);
    return () => clearInterval(timer);
  });
</script>

<div class="page-enter space-y-4 flex flex-col" style="height: calc(100vh - 8rem)">
  <div class="flex items-center justify-between flex-shrink-0">
    <div>
      <h1 class="text-2xl font-semibold text-[var(--color-text-primary)]">System Log</h1>
      <p class="text-sm text-[var(--color-text-muted)]">{filtered.length} lines {search ? `(filtered from ${lines.length})` : ''}</p>
    </div>
    <div class="flex items-center gap-2 flex-wrap">
      <button class="px-3 py-1.5 rounded-lg text-sm font-medium bg-[var(--color-surface-700)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-600)] border border-[var(--color-border)] transition-colors flex items-center gap-1.5"
        onclick={loadLog}>
        <RefreshCw size={14} class={loading ? 'animate-spin' : ''} /> Refresh
      </button>
      <button class="px-3 py-1.5 rounded-lg text-sm font-medium bg-[var(--color-surface-700)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-600)] border border-[var(--color-border)] transition-colors flex items-center gap-1.5"
        onclick={exportLog}>
        Export
      </button>
      <button class="px-3 py-1.5 rounded-lg text-sm font-medium bg-[var(--color-danger)]/15 text-[var(--color-danger)] hover:bg-[var(--color-danger)]/25 transition-colors flex items-center gap-1.5"
        onclick={() => { lines = []; }}>
        Clear
      </button>
      <button class="px-3 py-1.5 rounded-lg text-sm font-medium transition-colors flex items-center gap-1.5 border border-[var(--color-border)]
        {autoScroll ? 'bg-[var(--color-accent)] text-[var(--color-text-primary)]' : 'bg-[var(--color-surface-700)] text-[var(--color-text-muted)]'}"
        onclick={() => { autoScroll = !autoScroll; if (autoScroll && logEl) logEl.scrollTo(0, logEl.scrollHeight); }}>
        <ArrowDown size={14} /> Auto-scroll
      </button>
    </div>
  </div>

  <!-- Search -->
  <div class="card flex items-center gap-2 px-3 py-2.5 text-sm flex-shrink-0">
    <Search size={15} class="text-[var(--color-text-muted)]" />
    <input type="text" bind:value={search} placeholder="Filter log (e.g. error, dnsmasq, dhcp...)" class="flex-1 bg-transparent border-none outline-none text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)]" />
  </div>

  <!-- Severity filter -->
  <div class="flex items-center gap-1.5 flex-shrink-0">
    {#each [
      { id: 'all', label: 'All', color: '' },
      { id: 'error', label: 'Errors', color: 'text-[var(--color-danger)]' },
      { id: 'warning', label: 'Warnings', color: 'text-[var(--color-warning)]' },
      { id: 'info', label: 'Info', color: 'text-[var(--color-accent)]' },
    ] as sev}
      <button class="px-3 py-1 rounded-lg text-xs font-medium transition-colors {severity === sev.id ? 'bg-[var(--color-accent)]/12 text-[var(--color-accent-light)]' : 'bg-[var(--color-surface-700)] text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]'}"
        onclick={() => severity = sev.id as typeof severity}>
        {sev.label}
      </button>
    {/each}
    <span class="text-xs text-[var(--color-text-muted)] ml-2">{filtered.length} / {lines.length}</span>
  </div>

  <!-- Log viewer -->
  <div bind:this={logEl}
    class="card flex-1 overflow-auto font-mono">
    {#if loading && lines.length === 0}
      <div class="p-8 text-center text-[var(--color-text-muted)]">Loading log...</div>
    {:else if filtered.length === 0}
      <div class="p-8 text-center text-[var(--color-text-muted)]">No log entries {search ? 'matching filter' : 'found'}</div>
    {:else}
      <table class="w-full">
        <tbody>
          {#each filtered as line, i}
            {@const parsed = parseTimestamp(line)}
            <tr class="border-b border-[var(--color-border)]/30 hover:bg-white/[0.02]">
              {#if parsed.time}
                <td class="px-3 py-1.5 text-[12px] text-[var(--color-text-muted)] whitespace-nowrap align-top w-0">{parsed.time.split(' ').slice(2, 4).join(' ')}</td>
              {/if}
              <td class="px-3 py-1.5 text-[13px] leading-relaxed {lineClass(line)} break-all">{parsed.rest || line}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
  </div>
</div>
