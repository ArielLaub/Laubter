<script lang="ts">
  import { onMount, onDestroy, tick } from 'svelte';
  import { subscribe } from '#lib/stores/websocket.ts';
  import { api } from '#lib/api/client.ts';
  import uPlot from 'uplot';
  import { Cpu, HardDrive, Activity, ArrowDown, ArrowUp } from '@lucide/svelte';

  // Gauge helpers (same as dashboard)
  function makeArc(r: number, cx: number, cy: number, sweep = 240, start = 150): string {
    const s = (start * Math.PI) / 180, e = ((start + sweep) * Math.PI) / 180;
    return `M ${cx + r * Math.cos(s)} ${cy + r * Math.sin(s)} A ${r} ${r} 0 1 1 ${cx + r * Math.cos(e)} ${cy + r * Math.sin(e)}`;
  }
  function gArcLen(r: number, sweep = 240): number { return (sweep / 360) * 2 * Math.PI * r; }
  function gArcOff(len: number, pct: number): number { return len * (1 - Math.max(0, Math.min(100, pct)) / 100); }
  const GR = 40, GCX = 48, GCY = 48;
  const gBgArc = makeArc(GR, GCX, GCY);
  const gLen = gArcLen(GR);
  const coreColors = ['#006fff', '#06b6d4', '#8b5cf6', '#ec4899', '#f59e0b', '#22c55e', '#ef4444', '#64748b'];
  function cpuColor(pct: number): string { return pct > 85 ? 'var(--color-danger)' : pct > 60 ? 'var(--color-warning)' : 'var(--color-accent)'; }
  function connColor(pct: number): string { return pct > 80 ? 'var(--color-danger)' : pct > 50 ? 'var(--color-warning)' : 'var(--color-accent)'; }
  function formatBytes(b: number): string { if (b >= 1e9) return (b / 1e9).toFixed(1) + ' GB'; if (b >= 1e6) return (b / 1e6).toFixed(0) + ' MB'; return (b / 1e3).toFixed(0) + ' KB'; }

  // Mini gauge helpers
  const G_R = 40, G_CX = 48, G_CY = 48, G_SWEEP = 240, G_START = 150;
  const G_LEN = (G_SWEEP / 360) * 2 * Math.PI * G_R;
  function miniArc(): string {
    const s = (G_START * Math.PI) / 180, e = ((G_START + G_SWEEP) * Math.PI) / 180;
    return `M ${G_CX + G_R * Math.cos(s)} ${G_CY + G_R * Math.sin(s)} A ${G_R} ${G_R} 0 1 1 ${G_CX + G_R * Math.cos(e)} ${G_CY + G_R * Math.sin(e)}`;
  }
  function miniOffset(pct: number): number { return G_LEN * (1 - Math.max(0, Math.min(100, pct)) / 100); }
  const mArc = miniArc();

  function tempColor(t: number): string {
    if (t > 75) return 'var(--color-danger)';
    if (t > 60) return 'var(--color-warning)';
    if (t > 45) return '#f59e0b';
    return 'var(--color-success)';
  }

  function fmtRateVal(b: number): string {
    if (b >= 1e6) return (b / 1e6).toFixed(1);
    if (b >= 1e3) return (b / 1e3).toFixed(0);
    return b.toFixed(0);
  }

  function fmtRateUnit(b: number): string {
    if (b >= 1e6) return 'MB/s';
    if (b >= 1e3) return 'KB/s';
    return 'B/s';
  }

  const metrics = subscribe<{
    cpu: number;
    cores: number[];
    memory: { total: number; used: number; percent: number; buffers: number; cached: number; free: number };
    uptime: number;
    load: number[];
    rxRate: number;
    txRate: number;
    temp: number;
    conns: number;
  }>('system:metrics');

  let timeRange = $state(600);
  const ranges = [
    { value: 600, label: '10m' },
    { value: 3600, label: '1H' },
    { value: 21600, label: '6H' },
    { value: 86400, label: '24H' },
  ];

  const MAX = 600;
  let cpuBuf: number[] = [];
  let memBuf: number[] = [];
  let rxBuf: number[] = [];
  let txBuf: number[] = [];
  let tempBuf: number[] = [];
  let connsBuf: number[] = [];
  let timeBuf: number[] = [];

  let cpuHistory = $state<number[]>([]);
  let memHistory = $state<number[]>([]);

  let cpuChartEl = $state<HTMLDivElement | null>(null);
  let memChartEl = $state<HTMLDivElement | null>(null);
  let tempChartEl = $state<HTMLDivElement | null>(null);
  let connsChartEl = $state<HTMLDivElement | null>(null);
  let netChartEl = $state<HTMLDivElement | null>(null);
  let cpuChart: uPlot | null = null;
  let memChart: uPlot | null = null;
  let tempChart: uPlot | null = null;
  let connsChart: uPlot | null = null;
  let netChart: uPlot | null = null;

  let lastMetricTs = 0;

  $effect(() => {
    const m = $metrics;
    if (!m) return;
    const now = Date.now() / 1000;
    if (now - lastMetricTs < 1) return;
    lastMetricTs = now;

    timeBuf.push(now);
    cpuBuf.push(m.cpu);
    memBuf.push(m.memory.percent);
    rxBuf.push(m.rxRate ?? 0);
    txBuf.push(m.txRate ?? 0);
    tempBuf.push(m.temp ?? 0);
    connsBuf.push(m.conns ?? 0);

    if (timeBuf.length > MAX) {
      timeBuf = timeBuf.slice(-MAX);
      cpuBuf = cpuBuf.slice(-MAX);
      memBuf = memBuf.slice(-MAX);
      rxBuf = rxBuf.slice(-MAX);
      txBuf = txBuf.slice(-MAX);
      tempBuf = tempBuf.slice(-MAX);
      connsBuf = connsBuf.slice(-MAX);
    }

    cpuHistory = [...cpuBuf];
    memHistory = [...memBuf];

    if (cpuChart) cpuChart.setData([new Float64Array(timeBuf), new Float64Array(cpuBuf)]);
    if (memChart) memChart.setData([new Float64Array(timeBuf), new Float64Array(memBuf)]);
    if (tempChart) tempChart.setData([new Float64Array(timeBuf), new Float64Array(tempBuf)]);
    if (connsChart) connsChart.setData([new Float64Array(timeBuf), new Float64Array(connsBuf)]);
    if (netChart) netChart.setData([new Float64Array(timeBuf), new Float64Array(rxBuf), new Float64Array(txBuf)]);
  });

  function makeOpts(el: HTMLDivElement, label: string, color: string, unit: string, max?: number): uPlot.Options {
    return {
      width: el.clientWidth,
      height: 160,
      cursor: { show: true },
      legend: { show: false },
      axes: [
        { show: false },
        {
          stroke: '#6b7280', size: 45,
          grid: { stroke: 'rgba(255,255,255,0.03)', width: 1 },
          ticks: { show: false },
          values: (_u: uPlot, vals: number[]) => vals.map(v => `${v.toFixed(0)}${unit}`),
          font: '10px monospace',
        }
      ],
      scales: { x: { time: false }, y: { min: 0, max } },
      series: [
        {},
        { label, stroke: color, fill: `${color}12`, width: 1.5 }
      ]
    };
  }

  async function loadHistory() {
    try {
      const hist = await api<{ ts: number; cpu: number; memPercent: number; rxRate: number; txRate: number; temp: number; conns: number }[]>(`/api/system/history?range=${timeRange}&points=400`);
      if (hist.length > 0) {
        timeBuf = hist.map(h => h.ts);
        cpuBuf = hist.map(h => h.cpu);
        memBuf = hist.map(h => h.memPercent);
        rxBuf = hist.map(h => h.rxRate ?? 0);
        txBuf = hist.map(h => h.txRate ?? 0);
        tempBuf = hist.map(h => h.temp ?? 0);
        connsBuf = hist.map(h => h.conns ?? 0);
        cpuHistory = [...cpuBuf];
        memHistory = [...memBuf];
        if (cpuChart) cpuChart.setData([new Float64Array(timeBuf), new Float64Array(cpuBuf)]);
        if (memChart) memChart.setData([new Float64Array(timeBuf), new Float64Array(memBuf)]);
        if (tempChart) tempChart.setData([new Float64Array(timeBuf), new Float64Array(tempBuf)]);
        if (connsChart) connsChart.setData([new Float64Array(timeBuf), new Float64Array(connsBuf)]);
        if (netChart) netChart.setData([new Float64Array(timeBuf), new Float64Array(rxBuf), new Float64Array(txBuf)]);
      }
    } catch {}
  }

  async function changeRange(r: number) {
    timeRange = r;
    await loadHistory();
  }

  onMount(async () => {
    try {
      const hist = await api<{ ts: number; cpu: number; memPercent: number; rxRate: number; txRate: number; temp: number; conns: number }[]>(`/api/system/history?range=${timeRange}&points=400`);
      if (hist.length > 0) {
        timeBuf = hist.map(h => h.ts);
        cpuBuf = hist.map(h => h.cpu);
        memBuf = hist.map(h => h.memPercent);
        rxBuf = hist.map(h => h.rxRate ?? 0);
        txBuf = hist.map(h => h.txRate ?? 0);
        tempBuf = hist.map(h => h.temp ?? 0);
        connsBuf = hist.map(h => h.conns ?? 0);
        cpuHistory = [...cpuBuf];
        memHistory = [...memBuf];
      }
    } catch {}

    await tick();
    await new Promise(r => requestAnimationFrame(r));
    await new Promise(r => requestAnimationFrame(r));
    if (cpuChartEl) cpuChart = new uPlot(makeOpts(cpuChartEl, 'CPU', '#006fff', '%', 100), [new Float64Array(timeBuf), new Float64Array(cpuBuf)], cpuChartEl);
    if (memChartEl) memChart = new uPlot(makeOpts(memChartEl, 'Memory', '#a78bfa', '%', 100), [new Float64Array(timeBuf), new Float64Array(memBuf)], memChartEl);
    if (tempChartEl) tempChart = new uPlot(makeOpts(tempChartEl, 'Temp', '#f59e0b', '°C', undefined), [new Float64Array(timeBuf), new Float64Array(tempBuf)], tempChartEl);
    if (connsChartEl) connsChart = new uPlot(makeOpts(connsChartEl, 'Conns', '#06b6d4', '', undefined), [new Float64Array(timeBuf), new Float64Array(connsBuf)], connsChartEl);
    if (netChartEl) {
      const netOpts: uPlot.Options = {
        width: netChartEl.clientWidth, height: 160,
        cursor: { show: true }, legend: { show: false },
        axes: [
          { show: false },
          {
            stroke: '#6b7280', size: 55,
            grid: { stroke: 'rgba(255,255,255,0.03)', width: 1 },
            ticks: { show: false },
            values: (_u: uPlot, vals: number[]) => vals.map(v => {
              if (v >= 1e6) return (v / 1e6).toFixed(1) + ' MB/s';
              if (v >= 1e3) return (v / 1e3).toFixed(0) + ' KB/s';
              return v.toFixed(0) + ' B/s';
            }),
            font: '10px monospace',
          }
        ],
        scales: { x: { time: false }, y: { min: 0 } },
        series: [
          {},
          { label: 'Download', stroke: '#58a6ff', fill: 'rgba(88,166,255,0.08)', width: 1.5 },
          { label: 'Upload', stroke: '#22c55e', fill: 'rgba(34,197,94,0.08)', width: 1.5 }
        ]
      };
      netChart = new uPlot(netOpts, [new Float64Array(timeBuf), new Float64Array(rxBuf), new Float64Array(txBuf)], netChartEl);
    }

    const ro = new ResizeObserver(() => {
      const pairs: [HTMLDivElement | null, uPlot | null][] = [
        [cpuChartEl, cpuChart], [memChartEl, memChart],
        [tempChartEl, tempChart], [connsChartEl, connsChart], [netChartEl, netChart]
      ];
      for (const [el, chart] of pairs) {
        if (el && chart) {
          const w = el.clientWidth;
          if (w > 0 && Math.abs(w - chart.width) > 10) {
            chart.setSize({ width: w, height: 160 });
          }
        }
      }
    });

    const els = [cpuChartEl, memChartEl, tempChartEl, connsChartEl, netChartEl];
    for (const el of els) {
      if (el?.parentElement) ro.observe(el.parentElement);
    }

    onDestroy(() => ro.disconnect());
  });
</script>

<svelte:head>
  <link rel="stylesheet" href="https://unpkg.com/uplot@1.6.31/dist/uPlot.min.css" />
</svelte:head>

<div class="page-enter space-y-6">
  <div class="flex items-center justify-between">
    <div>
      <h1 class="text-2xl font-semibold text-[var(--color-text-primary)]">Statistics</h1>
      <p class="text-sm text-[var(--color-text-muted)]">Real-time system metrics</p>
    </div>
    <div class="flex gap-1 p-1 rounded-xl bg-[var(--color-surface-800)] border border-[var(--color-border)]">
      {#each ranges as r}
        <button class="px-3 py-1 text-xs font-medium rounded-lg transition-colors
          {timeRange === r.value ? 'bg-[var(--color-accent)]/12 text-[var(--color-accent-light)]' : 'text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]'}"
          onclick={() => changeRange(r.value)}>{r.label}</button>
      {/each}
    </div>
  </div>

  <!-- Live gauge cards — dashboard style -->
  <div class="grid grid-cols-2 lg:grid-cols-3 gap-4">
    <!-- CPU — multi-core arcs -->
    <div class="card p-4 flex flex-col items-center justify-between h-[160px]">
      <svg viewBox="0 0 96 76" class="w-full max-w-[120px]">
        <path d={gBgArc} fill="none" stroke="var(--color-surface-600)" stroke-width="7" stroke-linecap="round" />
        {#each ($metrics?.cores ?? []) as coreVal, i}
          {@const cr = GR - (i + 1) * 5}
          {#if cr > 15}
            {@const ca = makeArc(cr, GCX, GCY)}
            {@const cl = gArcLen(cr)}
            <path d={ca} fill="none" stroke="var(--color-surface-700)" stroke-width="2" stroke-linecap="round" />
            <path d={ca} fill="none" stroke={coreColors[i % coreColors.length]} stroke-width="2" stroke-linecap="round" opacity="0.7"
              class="gauge-arc" stroke-dasharray={cl} stroke-dashoffset={gArcOff(cl, coreVal)} />
          {/if}
        {/each}
        <path d={gBgArc} fill="none" stroke={cpuColor($metrics?.cpu ?? 0)} stroke-width="7" stroke-linecap="round"
          class="gauge-arc" stroke-dasharray={gLen} stroke-dashoffset={gArcOff(gLen, $metrics?.cpu ?? 0)} />
        <text x={GCX} y={GCY - 2} text-anchor="middle" fill="var(--color-text-primary)" font-size="18" font-weight="700" font-family="var(--font-mono)">{$metrics?.cpu ?? 0}%</text>
      </svg>
      <div class="text-center">
        <div class="text-[10px] text-[var(--color-text-muted)] uppercase tracking-wider">CPU</div>
        <div class="text-[9px] text-[var(--color-text-muted)] font-mono">Load {$metrics?.load?.map(l => l.toFixed(2)).join(' ') ?? ''}</div>
      </div>
    </div>

    <!-- Memory — stacked bar -->
    <div class="card p-4 flex flex-col items-center justify-between h-[160px]">
      <div class="flex-1 flex flex-col items-center justify-center w-full px-2">
        <div class="text-2xl font-bold font-mono text-[var(--color-text-primary)] mb-1">{$metrics?.memory?.percent ?? 0}<span class="text-sm text-[var(--color-text-muted)]">%</span></div>
        <div class="w-full h-3 bg-[var(--color-surface-700)] rounded-full overflow-hidden flex">
          <div class="h-full transition-all duration-700" style="width: {(($metrics?.memory?.used ?? 0) / ($metrics?.memory?.total ?? 1)) * 100}%; background: #a78bfa"></div>
          <div class="h-full transition-all duration-700" style="width: {(($metrics?.memory?.buffers ?? 0) / ($metrics?.memory?.total ?? 1)) * 100}%; background: #06b6d4; opacity: 0.6"></div>
          <div class="h-full transition-all duration-700" style="width: {(($metrics?.memory?.cached ?? 0) / ($metrics?.memory?.total ?? 1)) * 100}%; background: #22c55e; opacity: 0.4"></div>
        </div>
        <div class="flex items-center gap-2 mt-1.5 text-[8px] text-[var(--color-text-muted)]">
          <span class="flex items-center gap-0.5"><span class="w-1.5 h-1.5 rounded-sm bg-[#a78bfa]"></span>Used</span>
          <span class="flex items-center gap-0.5"><span class="w-1.5 h-1.5 rounded-sm bg-[#06b6d4] opacity-60"></span>Buf</span>
          <span class="flex items-center gap-0.5"><span class="w-1.5 h-1.5 rounded-sm bg-[#22c55e] opacity-40"></span>Cache</span>
        </div>
      </div>
      <div class="text-center">
        <div class="text-[10px] text-[var(--color-text-muted)] uppercase tracking-wider">Memory</div>
        <div class="text-[9px] text-[var(--color-text-muted)] font-mono">{formatBytes($metrics?.memory?.used ?? 0)} / {formatBytes($metrics?.memory?.total ?? 0)}</div>
      </div>
    </div>

    <!-- Temperature — thermometer -->
    <div class="card p-4 flex flex-col items-center justify-between h-[160px]">
      <svg viewBox="0 0 96 76" class="w-full max-w-[120px]">
        <rect x="36" y="4" width="8" height="48" rx="4" fill="var(--color-surface-600)" />
        <clipPath id="st-tube"><rect x="36" y="4" width="8" height="48" rx="4" /></clipPath>
        <rect x="36" y={4 + 48 * (1 - Math.max(0, Math.min(100, (($metrics?.temp ?? 0) - 20) / 70 * 100)) / 100)} width="8" height={48 * Math.max(0, Math.min(100, (($metrics?.temp ?? 0) - 20) / 70 * 100)) / 100} fill={tempColor($metrics?.temp ?? 0)} clip-path="url(#st-tube)" class="gauge-arc" />
        <circle cx="40" cy="58" r="8" fill={tempColor($metrics?.temp ?? 0)} opacity="0.9" />
        <text x="58" y="36" text-anchor="start" fill={tempColor($metrics?.temp ?? 0)} font-size="18" font-weight="700" font-family="var(--font-mono)">{($metrics?.temp ?? 0).toFixed(0)}&deg;</text>
      </svg>
      <div class="text-[10px] text-[var(--color-text-muted)] uppercase tracking-wider">Temperature</div>
    </div>

    <!-- Download -->
    <div class="card p-4 flex flex-col items-center justify-between h-[160px]" style="background: linear-gradient(135deg, var(--color-surface-800) 60%, rgba(88,166,255,0.06))">
      <div class="flex-1 flex flex-col items-center justify-center">
        <ArrowDown size={16} class="text-[#58a6ff] mb-1" />
        <div class="text-2xl font-bold font-mono text-[#58a6ff]">{fmtRateVal($metrics?.rxRate ?? 0)}</div>
        <div class="text-[10px] text-[#58a6ff]/60 font-mono">{fmtRateUnit($metrics?.rxRate ?? 0)}</div>
      </div>
      <div class="text-[10px] text-[var(--color-text-muted)] uppercase tracking-wider">Download</div>
    </div>

    <!-- Upload -->
    <div class="card p-4 flex flex-col items-center justify-between h-[160px]" style="background: linear-gradient(135deg, var(--color-surface-800) 60%, rgba(34,197,94,0.06))">
      <div class="flex-1 flex flex-col items-center justify-center">
        <ArrowUp size={16} class="text-[var(--color-success)] mb-1" />
        <div class="text-2xl font-bold font-mono text-[var(--color-success)]">{fmtRateVal($metrics?.txRate ?? 0)}</div>
        <div class="text-[10px] text-[var(--color-success)]/60 font-mono">{fmtRateUnit($metrics?.txRate ?? 0)}</div>
      </div>
      <div class="text-[10px] text-[var(--color-text-muted)] uppercase tracking-wider">Upload</div>
    </div>

    <!-- Connections — progress bar -->
    <div class="card p-4 flex flex-col items-center justify-between h-[160px]">
      <div class="flex-1 flex flex-col items-center justify-center w-full px-2">
        <div class="text-2xl font-bold font-mono text-[var(--color-text-primary)] mb-1">{($metrics?.conns ?? 0).toLocaleString()}</div>
        <div class="w-full h-2.5 bg-[var(--color-surface-700)] rounded-full overflow-hidden">
          <div class="h-full rounded-full transition-all duration-700" style="width: {Math.min(100, (($metrics?.conns ?? 0) / 65536) * 100)}%; background: {connColor(Math.min(100, (($metrics?.conns ?? 0) / 65536) * 100))}"></div>
        </div>
        <div class="text-[9px] text-[var(--color-text-muted)] font-mono mt-1">{(Math.min(100, (($metrics?.conns ?? 0) / 65536) * 100)).toFixed(1)}%</div>
      </div>
      <div class="text-[10px] text-[var(--color-text-muted)] uppercase tracking-wider">Connections</div>
    </div>
  </div>

  <!-- Charts: 2 per row -->
  <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
    <div class="card p-5">
      <div class="flex items-center gap-2 text-sm text-[var(--color-text-muted)] mb-3"><Cpu size={15} /> CPU Usage</div>
      <div bind:this={cpuChartEl}></div>
    </div>

    <div class="card p-5">
      <div class="flex items-center gap-2 text-sm text-[var(--color-text-muted)] mb-3"><HardDrive size={15} /> Memory Usage</div>
      <div bind:this={memChartEl}></div>
    </div>
  </div>

  <!-- Temperature + Connections + Network -->
  <div class="grid grid-cols-1 lg:grid-cols-3 gap-4">
    <div class="card p-5">
      <div class="flex items-center gap-2 text-sm text-[var(--color-text-muted)] mb-3">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 14.76V3.5a2.5 2.5 0 0 0-5 0v11.26a4.5 4.5 0 1 0 5 0z"/></svg>
        Temperature
      </div>
      <div bind:this={tempChartEl}></div>
    </div>

    <div class="card p-5">
      <div class="flex items-center gap-2 text-sm text-[var(--color-text-muted)] mb-3"><Activity size={15} /> Connections</div>
      <div bind:this={connsChartEl}></div>
    </div>

    <div class="card p-5">
      <div class="flex items-center justify-between mb-3">
        <div class="flex items-center gap-2 text-sm text-[var(--color-text-muted)]"><Activity size={15} /> Network Throughput</div>
        <div class="flex items-center gap-4 text-[10px]">
          <span class="flex items-center gap-1.5"><span class="w-2 h-2 rounded-full bg-[#58a6ff]"></span> Download</span>
          <span class="flex items-center gap-1.5"><span class="w-2 h-2 rounded-full bg-[#22c55e]"></span> Upload</span>
        </div>
      </div>
      <div bind:this={netChartEl}></div>
    </div>
  </div>
</div>

<style>
  .gauge-arc { transition: stroke-dashoffset 0.8s cubic-bezier(0.4, 0, 0.2, 1), stroke 0.3s ease; }
</style>
