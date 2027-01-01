<script lang="ts">
  import { subscribe } from '#lib/stores/websocket.ts';
  import { api } from '#lib/api/client.ts';
  import { ArrowDown, ArrowUp, Wifi, Globe, Search, Radio } from '@lucide/svelte';

  type Tab = 'speedtest' | 'ping' | 'traceroute' | 'dns';
  let activeTab = $state<Tab>('speedtest');

  // --- Speed Test ---
  type SpeedMode = 'wan' | 'lan';
  let speedMode = $state<SpeedMode>('wan');

  const speedStream = subscribe<{
    running: boolean; phase: string; download: number; upload: number;
    ping: number; jitter: number; progress: number;
    downloadProgress: number; uploadProgress: number;
    downloadLatency: number; uploadLatency: number;
    error?: string; server?: string; isp?: string; externalIp?: string;
    resultUrl?: string; packetLoss?: number; installed: boolean;
  }>('diagnostics:speedtest');

  // LAN speed test state
  let lanRunning = $state(false);
  let lanPhase = $state<'idle' | 'download' | 'upload' | 'done'>('idle');
  let lanDownload = $state(0);
  let lanUpload = $state(0);
  let lanProgress = $state(0);

  async function startWanTest() {
    await api('/api/diagnostics/speedtest/start', { method: 'POST' });
  }

  async function startLanTest() {
    lanRunning = true;
    lanPhase = 'download';
    lanDownload = 0;
    lanUpload = 0;
    lanProgress = 0;

    // Download — multiple rounds, progressively larger, keep best
    const dlSizes = [10_000_000, 50_000_000, 100_000_000, 200_000_000];
    let bestDl = 0;
    for (let i = 0; i < dlSizes.length; i++) {
      try {
        const start = performance.now();
        const res = await fetch(`/api/diagnostics/lan/download?bytes=${dlSizes[i]}`);
        const blob = await res.blob();
        const ms = performance.now() - start;
        const mbps = (blob.size * 8) / (ms / 1000) / 1_000_000;
        if (mbps > bestDl) bestDl = mbps;
        lanDownload = bestDl;
      } catch {}
      lanProgress = ((i + 1) / dlSizes.length) * 45;
    }

    lanPhase = 'upload';
    lanProgress = 50;

    // Upload — multiple rounds
    const ulSizes = [10_000_000, 50_000_000, 100_000_000];
    let bestUl = 0;
    for (let i = 0; i < ulSizes.length; i++) {
      try {
        const data = new Uint8Array(ulSizes[i]);
        const start = performance.now();
        await fetch('/api/diagnostics/lan/upload', {
          method: 'POST',
          body: data,
          headers: { 'Content-Type': 'application/octet-stream' }
        });
        const ms = performance.now() - start;
        const mbps = (ulSizes[i] * 8) / (ms / 1000) / 1_000_000;
        if (mbps > bestUl) bestUl = mbps;
        lanUpload = bestUl;
      } catch {}
      lanProgress = 50 + ((i + 1) / ulSizes.length) * 45;
    }

    lanProgress = 100;
    lanPhase = 'done';
    lanRunning = false;
  }

  // Active speed values (depending on mode)
  const isRunning = $derived(speedMode === 'wan' ? ($speedStream?.running ?? false) : lanRunning);
  const dlSpeed = $derived(speedMode === 'wan' ? ($speedStream?.download ?? 0) : lanDownload);
  const ulSpeed = $derived(speedMode === 'wan' ? ($speedStream?.upload ?? 0) : lanUpload);
  const pingMs = $derived(speedMode === 'wan' ? ($speedStream?.ping ?? 0) : 0);
  const phase = $derived(speedMode === 'wan' ? ($speedStream?.phase ?? 'idle') : lanPhase);
  const progress = $derived(speedMode === 'wan' ? ($speedStream?.progress ?? 0) : lanProgress);

  // Gauge SVG
  const G_R = 58, G_CX = 70, G_CY = 70, G_SWEEP = 240, G_START = 150;
  const G_LEN = (G_SWEEP / 360) * 2 * Math.PI * G_R;
  function gArc(): string {
    const s = (G_START * Math.PI) / 180, e = ((G_START + G_SWEEP) * Math.PI) / 180;
    return `M ${G_CX + G_R * Math.cos(s)} ${G_CY + G_R * Math.sin(s)} A ${G_R} ${G_R} 0 1 1 ${G_CX + G_R * Math.cos(e)} ${G_CY + G_R * Math.sin(e)}`;
  }
  function gOff(pct: number): number { return G_LEN * (1 - Math.max(0, Math.min(100, pct)) / 100); }
  const arc = gArc();
  const GAUGE_MAX = 2500;
  function speedPct(mbps: number): number { return Math.min(100, (mbps / GAUGE_MAX) * 100); }

  // --- Network Tools ---
  let toolHost = $state('1.1.1.1');

  const pingStream = subscribe<{ running: boolean; line?: string; output?: string }>('diagnostics:ping');
  const traceStream = subscribe<{ running: boolean; line?: string; output?: string }>('diagnostics:traceroute');
  const dnsStream = subscribe<{ running: boolean; line?: string; output?: string }>('diagnostics:nslookup');

  async function runPing() {
    if (!toolHost.trim()) return;
    await api('/api/diagnostics/ping', { method: 'POST', body: JSON.stringify({ host: toolHost, count: 10 }) });
  }
  async function runTrace() {
    if (!toolHost.trim()) return;
    await api('/api/diagnostics/traceroute', { method: 'POST', body: JSON.stringify({ host: toolHost }) });
  }
  async function runDns() {
    if (!toolHost.trim()) return;
    await api('/api/diagnostics/nslookup', { method: 'POST', body: JSON.stringify({ host: toolHost }) });
  }

  function toolOutput(tab: Tab): string {
    if (tab === 'ping') return $pingStream?.output ?? '';
    if (tab === 'traceroute') return $traceStream?.output ?? '';
    if (tab === 'dns') return $dnsStream?.output ?? '';
    return '';
  }
  function toolRunning(tab: Tab): boolean {
    if (tab === 'ping') return $pingStream?.running ?? false;
    if (tab === 'traceroute') return $traceStream?.running ?? false;
    if (tab === 'dns') return $dnsStream?.running ?? false;
    return false;
  }
</script>

<div class="page-enter space-y-6">
  <div>
    <h1 class="text-2xl font-semibold text-[var(--color-text-primary)]">Diagnostics</h1>
    <p class="text-sm text-[var(--color-text-muted)]">Network speed test and diagnostic tools</p>
  </div>

  <!-- Tabs -->
  <div class="flex gap-1 p-1 rounded-xl bg-[var(--color-surface-800)] border border-[var(--color-border)] overflow-x-auto">
    {#each [
      { id: 'speedtest', label: 'Speed Test' },
      { id: 'ping', label: 'Ping' },
      { id: 'traceroute', label: 'Traceroute' },
      { id: 'dns', label: 'DNS Lookup' },
    ] as tab}
      <button class="px-4 py-1.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap
        {activeTab === tab.id ? 'bg-[var(--color-accent)]/12 text-[var(--color-accent-light)]' : 'text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]'}"
        onclick={() => activeTab = tab.id as Tab}>
        {tab.label}
      </button>
    {/each}
  </div>

  <!-- =================== SPEED TEST =================== -->
  {#if activeTab === 'speedtest'}
    <!-- WAN / LAN toggle -->
    <div class="flex items-center justify-center gap-2">
      <div class="flex gap-1 p-1 rounded-xl bg-[var(--color-surface-800)] border border-[var(--color-border)]">
        <button class="px-4 py-1.5 text-sm font-medium rounded-lg transition-colors flex items-center gap-2
          {speedMode === 'wan' ? 'bg-[var(--color-accent)]/12 text-[var(--color-accent-light)]' : 'text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]'}"
          onclick={() => speedMode = 'wan'}>
          <Globe size={14} /> Internet (WAN)
        </button>
        <button class="px-4 py-1.5 text-sm font-medium rounded-lg transition-colors flex items-center gap-2
          {speedMode === 'lan' ? 'bg-[var(--color-accent)]/12 text-[var(--color-accent-light)]' : 'text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]'}"
          onclick={() => speedMode = 'lan'}>
          <Wifi size={14} /> LAN / WiFi
        </button>
      </div>
    </div>

    <!-- Gauges -->
    <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-2xl mx-auto">
      <!-- Download gauge -->
      <div class="card p-6 flex flex-col items-center" style="background: linear-gradient(135deg, var(--color-surface-800) 60%, rgba(0,111,255,0.06))">
        <svg viewBox="0 0 140 110" class="w-full max-w-[220px]">
          <path d={arc} fill="none" stroke="var(--color-surface-600)" stroke-width="10" stroke-linecap="round" />
          <path d={arc} fill="none" stroke="#006fff" stroke-width="10" stroke-linecap="round"
            class="gauge-arc" stroke-dasharray={G_LEN} stroke-dashoffset={gOff(speedPct(dlSpeed))} />
          <text x={G_CX} y={G_CY - 6} text-anchor="middle" fill="var(--color-text-primary)" font-size="32" font-weight="700" font-family="var(--font-mono)">
            {dlSpeed > 0 ? dlSpeed.toFixed(0) : '—'}
          </text>
          <text x={G_CX} y={G_CY + 14} text-anchor="middle" fill="var(--color-text-muted)" font-size="12">Mbps</text>
        </svg>
        <div class="flex items-center gap-2 mt-2">
          <ArrowDown size={16} class="text-[#006fff]" />
          <span class="text-sm font-semibold text-[var(--color-text-primary)]">Download</span>
        </div>
      </div>

      <!-- Upload gauge -->
      <div class="card p-6 flex flex-col items-center" style="background: linear-gradient(135deg, var(--color-surface-800) 60%, rgba(6,182,212,0.06))">
        <svg viewBox="0 0 140 110" class="w-full max-w-[220px]">
          <path d={arc} fill="none" stroke="var(--color-surface-600)" stroke-width="10" stroke-linecap="round" />
          <path d={arc} fill="none" stroke="#06b6d4" stroke-width="10" stroke-linecap="round"
            class="gauge-arc" stroke-dasharray={G_LEN} stroke-dashoffset={gOff(speedPct(ulSpeed))} />
          <text x={G_CX} y={G_CY - 6} text-anchor="middle" fill="var(--color-text-primary)" font-size="32" font-weight="700" font-family="var(--font-mono)">
            {ulSpeed > 0 ? ulSpeed.toFixed(0) : '—'}
          </text>
          <text x={G_CX} y={G_CY + 14} text-anchor="middle" fill="var(--color-text-muted)" font-size="12">Mbps</text>
        </svg>
        <div class="flex items-center gap-2 mt-2">
          <ArrowUp size={16} class="text-[#06b6d4]" />
          <span class="text-sm font-semibold text-[var(--color-text-primary)]">Upload</span>
        </div>
      </div>
    </div>

    <!-- Ping/Jitter + Server info -->
    <div class="flex flex-col items-center gap-4">
      {#if pingMs > 0 || $speedStream?.server}
        <div class="flex items-center gap-6 text-sm flex-wrap justify-center">
          {#if pingMs > 0}
            <div class="text-center">
              <div class="text-xl font-bold font-mono text-[var(--color-text-primary)]">{pingMs.toFixed(0)}</div>
              <div class="text-[11px] text-[var(--color-text-muted)] uppercase">Ping (ms)</div>
            </div>
          {/if}
          {#if ($speedStream?.jitter ?? 0) > 0}
            <div class="text-center">
              <div class="text-xl font-bold font-mono text-[var(--color-text-primary)]">{$speedStream?.jitter?.toFixed(1)}</div>
              <div class="text-[11px] text-[var(--color-text-muted)] uppercase">Jitter (ms)</div>
            </div>
          {/if}
          {#if $speedStream?.server}
            <div class="text-center">
              <div class="text-sm text-[var(--color-text-secondary)]">{$speedStream.server}</div>
              <div class="text-[11px] text-[var(--color-text-muted)] uppercase">Server</div>
            </div>
          {/if}
          {#if $speedStream?.isp}
            <div class="text-center">
              <div class="text-sm text-[var(--color-text-secondary)]">{$speedStream.isp}</div>
              <div class="text-[11px] text-[var(--color-text-muted)] uppercase">ISP</div>
            </div>
          {/if}
        </div>
      {/if}

      {#if isRunning}
        <div class="w-full max-w-md">
          <div class="flex items-center justify-between text-xs text-[var(--color-text-muted)] mb-1">
            <span>{phase === 'ping' ? 'Measuring latency...' : phase === 'download' ? `Downloading... ${$speedStream?.downloadProgress ?? 0}%` : phase === 'upload' ? `Uploading... ${$speedStream?.uploadProgress ?? 0}%` : 'Starting...'}</span>
            <span>{progress.toFixed(0)}%</span>
          </div>
          <div class="w-full h-1.5 bg-[var(--color-surface-700)] rounded-full overflow-hidden">
            <div class="h-full rounded-full bg-[var(--color-accent)] transition-all duration-500" style="width: {progress}%"></div>
          </div>
        </div>
      {/if}

      {#if speedMode === 'wan' && $speedStream?.installed === false}
        <div class="card p-4 text-center max-w-md">
          <p class="text-sm text-[var(--color-text-muted)] mb-2">Ookla Speedtest CLI is not installed on the router.</p>
          <code class="text-[11px] text-[var(--color-text-secondary)] bg-[var(--color-surface-700)] px-3 py-1.5 rounded-lg block font-mono">wget -qO- https://install.speedtest.net/app/cli/ookla-speedtest-1.2.0-linux-aarch64.tgz | tar xz -C /usr/local/bin/ speedtest</code>
        </div>
      {:else}
        <button class="px-8 py-3 rounded-xl text-sm font-semibold transition-all disabled:opacity-50
          {isRunning ? 'bg-[var(--color-surface-700)] text-[var(--color-text-muted)]' : 'bg-[var(--color-accent)] text-white hover:brightness-110'}"
          disabled={isRunning}
          onclick={() => speedMode === 'wan' ? startWanTest() : startLanTest()}>
          {#if isRunning}
            Testing...
          {:else}
            {speedMode === 'wan' ? 'Test Internet Speed' : 'Test LAN Speed'}
          {/if}
        </button>
      {/if}

      {#if $speedStream?.error && speedMode === 'wan'}
        <div class="text-xs text-[var(--color-danger)] bg-[rgba(255,69,58,0.08)] px-4 py-2 rounded-xl max-w-md text-center">{$speedStream.error}</div>
      {/if}

      {#if $speedStream?.resultUrl && phase === 'done' && speedMode === 'wan'}
        <a href={$speedStream.resultUrl} target="_blank" rel="noopener" class="text-xs text-[var(--color-accent-light)] hover:underline">View full results on Speedtest.net</a>
      {/if}

      <p class="text-[11px] text-[var(--color-text-muted)] text-center max-w-md">
        {speedMode === 'wan'
          ? 'Measures your router\'s internet connection speed via Ookla Speedtest.net servers.'
          : 'Measures the speed between your browser and the router. Tests your WiFi or LAN throughput.'}
      </p>
    </div>

  <!-- =================== NETWORK TOOLS =================== -->
  {:else}
    <div class="space-y-4">
      <!-- Host input + run -->
      <div class="flex items-center gap-3">
        <div class="flex items-center gap-2 px-3 py-2.5 bg-[var(--color-surface-800)] border border-[var(--color-border)] rounded-xl text-sm flex-1">
          <Search size={15} class="text-[var(--color-text-muted)]" />
          <input type="text" bind:value={toolHost}
            placeholder={activeTab === 'dns' ? 'e.g. google.com' : 'e.g. 1.1.1.1 or google.com'}
            class="flex-1 bg-transparent border-none outline-none text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)]"
            onkeydown={(e) => { if (e.key === 'Enter') { if (activeTab === 'ping') runPing(); else if (activeTab === 'traceroute') runTrace(); else runDns(); } }} />
        </div>
        <button class="px-5 py-2.5 rounded-xl text-sm font-medium bg-[var(--color-accent)] text-white hover:brightness-110 transition-all disabled:opacity-50"
          disabled={toolRunning(activeTab)}
          onclick={() => { if (activeTab === 'ping') runPing(); else if (activeTab === 'traceroute') runTrace(); else runDns(); }}>
          {toolRunning(activeTab) ? 'Running...' : 'Run'}
        </button>
      </div>

      <!-- Output -->
      <div class="card overflow-hidden font-mono text-[13px]">
        <div class="px-4 py-2.5 border-b border-[var(--color-border)] flex items-center justify-between">
          <span class="text-xs text-[var(--color-text-muted)] uppercase tracking-wider">
            {activeTab === 'ping' ? 'Ping' : activeTab === 'traceroute' ? 'Traceroute' : 'DNS Lookup'} Output
          </span>
          {#if toolRunning(activeTab)}
            <span class="text-xs text-[var(--color-accent-light)]">Running...</span>
          {/if}
        </div>
        <div class="p-4 max-h-[500px] overflow-y-auto">
          {#if toolOutput(activeTab)}
            <pre class="text-[var(--color-text-secondary)] whitespace-pre-wrap leading-relaxed">{toolOutput(activeTab)}</pre>
          {:else}
            <div class="text-[var(--color-text-muted)] text-center py-8">
              Enter a host and click Run to start.
            </div>
          {/if}
        </div>
      </div>
    </div>
  {/if}
</div>

<style>
  .gauge-arc { transition: stroke-dashoffset 0.8s cubic-bezier(0.4, 0, 0.2, 1), stroke 0.3s ease; }
</style>
