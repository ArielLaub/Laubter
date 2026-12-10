/**
 * System plugin — board info, CPU, memory, load, uptime.
 * Keeps in-memory history ring buffer for instant chart seeding.
 */

import { readFile } from 'node:fs/promises';
import { sendJson } from '../core/router.js';
import type { Plugin, PluginContext, PluginRegistration } from '../types/plugin.js';

interface CpuSample {
  user: number; nice: number; system: number; idle: number;
  iowait: number; irq: number; softirq: number;
}

interface MetricPoint {
  ts: number;
  cpu: number;
  memPercent: number;
  rxRate: number;
  txRate: number;
  temp: number;
  conns: number;
  uptime: number;
}

// Network byte counters for rate calculation
let prevRxBytes = 0;
let prevTxBytes = 0;
let prevNetTs = 0;

async function getTemperature(): Promise<number> {
  try {
    // Try thermal zones
    const temp = await readFile('/sys/class/thermal/thermal_zone0/temp', 'utf-8');
    return parseInt(temp.trim()) / 1000; // millidegrees to degrees
  } catch {
    return 0;
  }
}

async function getConntrack(): Promise<number> {
  try {
    const count = await readFile('/proc/sys/net/netfilter/nf_conntrack_count', 'utf-8');
    return parseInt(count.trim());
  } catch {
    return 0;
  }
}

async function getNetBytes(): Promise<{ rx: number; tx: number }> {
  try {
    // Read WAN interface (eth1) or fallback to br-lan
    const rx = parseInt(await readFile('/sys/class/net/eth1/statistics/rx_bytes', 'utf-8').catch(() => readFile('/sys/class/net/br-lan/statistics/rx_bytes', 'utf-8')));
    const tx = parseInt(await readFile('/sys/class/net/eth1/statistics/tx_bytes', 'utf-8').catch(() => readFile('/sys/class/net/br-lan/statistics/tx_bytes', 'utf-8')));
    return { rx: rx || 0, tx: tx || 0 };
  } catch {
    return { rx: 0, tx: 0 };
  }
}

let prevCpu: CpuSample | null = null;
let prevCpuCores: CpuSample[] = [];
let cpuCoreCount = 0;

// Ring buffer: keeps last 43200 samples (24h at 2s intervals)
const HISTORY_MAX = 43200;
const history: MetricPoint[] = [];

function parseCpuLine(line: string): CpuSample {
  const parts = line.split(/\s+/).slice(1).map(Number);
  return {
    user: parts[0], nice: parts[1], system: parts[2], idle: parts[3],
    iowait: parts[4] ?? 0, irq: parts[5] ?? 0, softirq: parts[6] ?? 0
  };
}

async function readCpuSamples(): Promise<{ total: CpuSample; cores: CpuSample[] }> {
  const stat = await readFile('/proc/stat', 'utf-8');
  const lines = stat.split('\n');
  const total = parseCpuLine(lines[0]);
  const cores: CpuSample[] = [];
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i].startsWith('cpu')) break;
    cores.push(parseCpuLine(lines[i]));
  }
  cpuCoreCount = cores.length;
  return { total, cores };
}

async function readCpuSample(): Promise<CpuSample> {
  return (await readCpuSamples()).total;
}

function cpuUsage(prev: CpuSample, curr: CpuSample): number {
  const prevTotal = Object.values(prev).reduce((a, b) => a + b, 0);
  const currTotal = Object.values(curr).reduce((a, b) => a + b, 0);
  const totalDiff = currTotal - prevTotal;
  const idleDiff = curr.idle - prev.idle;
  if (totalDiff === 0) return 0;
  return Math.round(((totalDiff - idleDiff) / totalDiff) * 100);
}

async function getMemory() {
  const meminfo = await readFile('/proc/meminfo', 'utf-8');
  const get = (key: string): number => {
    const match = meminfo.match(new RegExp(`${key}:\\s+(\\d+)`));
    return match ? parseInt(match[1]) * 1024 : 0;
  };
  const total = get('MemTotal');
  const free = get('MemFree');
  const buffers = get('Buffers');
  const cached = get('Cached');
  const available = get('MemAvailable') || (free + buffers + cached);
  // Used = total - free - buffers - cached (matches LuCI / OpenWrt convention)
  const used = total - free - buffers - cached;
  return { total, used, free, buffers, cached, available, percent: total > 0 ? Math.round((used / total) * 100) : 0 };
}

async function getStorage() {
  const { execFile } = await import('node:child_process');
  return new Promise<{ root: DiskInfo; tmp: DiskInfo }>((resolve) => {
    execFile('df', ['-k', '/', '/tmp'], (err, stdout) => {
      if (err) { resolve({ root: { total: 0, used: 0, available: 0, percent: 0 }, tmp: { total: 0, used: 0, available: 0, percent: 0 } }); return; }
      const lines = stdout.trim().split('\n').slice(1); // skip header
      const parse = (line: string): DiskInfo => {
        const parts = line.split(/\s+/);
        const total = parseInt(parts[1] ?? '0') * 1024;
        const used = parseInt(parts[2] ?? '0') * 1024;
        const available = parseInt(parts[3] ?? '0') * 1024;
        const percent = total > 0 ? Math.round((used / total) * 100) : 0;
        return { total, used, available, percent };
      };
      resolve({ root: parse(lines[0] ?? ''), tmp: parse(lines[1] ?? lines[0] ?? '') });
    });
  });
}

interface DiskInfo { total: number; used: number; available: number; percent: number; }

async function getUptime() {
  const raw = await readFile('/proc/uptime', 'utf-8');
  const [up, idle] = raw.trim().split(' ').map(Number);
  return { uptime: Math.floor(up), idle: Math.floor(idle) };
}

async function getLoadAvg(): Promise<number[]> {
  const raw = await readFile('/proc/loadavg', 'utf-8');
  return raw.trim().split(' ').slice(0, 3).map(Number);
}

/** Latest point from the 2s collector — shared with other plugins (e.g. MQTT) */
let latestPoint: MetricPoint | null = null;
export function getLatestMetrics(): MetricPoint | null { return latestPoint; }

async function collectMetrics() {
  const [mem, uptime, load, net, temp, conns] = await Promise.all([getMemory(), getUptime(), getLoadAvg(), getNetBytes(), getTemperature(), getConntrack()]);
  const cpuData = await readCpuSamples();
  const usage = prevCpu ? cpuUsage(prevCpu, cpuData.total) : 0;
  const coreUsages = cpuData.cores.map((core, i) =>
    prevCpuCores[i] ? cpuUsage(prevCpuCores[i], core) : 0
  );
  prevCpu = cpuData.total;
  prevCpuCores = cpuData.cores;

  const now = Date.now() / 1000;
  let rxRate = 0, txRate = 0;
  if (prevNetTs > 0 && prevRxBytes > 0) {
    const dt = now - prevNetTs;
    if (dt > 0 && dt < 30) {
      rxRate = Math.max(0, (net.rx - prevRxBytes) / dt);
      txRate = Math.max(0, (net.tx - prevTxBytes) / dt);
    }
  }
  prevRxBytes = net.rx;
  prevTxBytes = net.tx;
  prevNetTs = now;

  const point: MetricPoint = {
    ts: now,
    cpu: usage,
    memPercent: mem.percent,
    rxRate,
    txRate,
    temp,
    conns,
    uptime: uptime.uptime
  };

  latestPoint = point;
  history.push(point);
  if (history.length > HISTORY_MAX) history.splice(0, history.length - HISTORY_MAX);

  return { cpu: usage, cores: coreUsages, memory: mem, uptime: uptime.uptime, load, rxRate, txRate, temp, conns };
}

const plugin: Plugin = {
  manifest: { name: 'system', version: '2.0.0', description: 'Board info, CPU, memory, load, uptime with history' },

  async setup(ctx: PluginContext): Promise<PluginRegistration> {
    return {
      routes: [
        {
          method: 'GET', path: '/api/system/board',
          handler: async (_req, res) => {
            const board = await ctx.ubus.call<Record<string, unknown>>('system', 'board', {});
            sendJson(res, 200, board);
          }
        },
        {
          method: 'GET', path: '/api/system/info',
          handler: async (_req, res) => {
            const [metrics, storage] = await Promise.all([collectMetrics(), getStorage()]);
            sendJson(res, 200, { ...metrics, storage });
          }
        },
        {
          method: 'GET', path: '/api/system/storage',
          handler: async (_req, res) => sendJson(res, 200, await getStorage())
        },
        {
          method: 'GET', path: '/api/system/history',
          handler: async (req, res) => {
            const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
            const range = parseInt(url.searchParams.get('range') ?? '600'); // seconds, default 10min
            const maxPoints = parseInt(url.searchParams.get('points') ?? '300');

            const cutoff = Date.now() / 1000 - range;
            let data = history.filter(p => p.ts >= cutoff);

            // Downsample if too many points
            if (data.length > maxPoints) {
              const step = Math.ceil(data.length / maxPoints);
              data = data.filter((_, i) => i % step === 0);
            }

            sendJson(res, 200, data);
          }
        },
        {
          method: 'GET', path: '/api/system/log',
          handler: async (_req, res) => {
            const { execFile } = await import('node:child_process');
            const { promisify } = await import('node:util');
            const exec = promisify(execFile);
            try {
              const { stdout } = await exec('logread', [], { timeout: 5000, maxBuffer: 2 * 1024 * 1024 });
              const lines = stdout.trim().split('\n').filter(Boolean);
              // Return last 500 lines
              sendJson(res, 200, lines.slice(-500));
            } catch {
              sendJson(res, 200, []);
            }
          }
        },

        // Internet speed config (user-defined max speeds for scaling)
        {
          method: 'GET', path: '/api/system/speed-config',
          handler: async (_req, res) => {
            try {
              const dlMax = await ctx.uci.getValue('laubter', 'speed', 'download_max') ?? '1000';
              const ulMax = await ctx.uci.getValue('laubter', 'speed', 'upload_max') ?? '250';
              const server = String(await ctx.uci.getValue('laubter', 'speed', 'server') ?? '');
              sendJson(res, 200, { downloadMax: parseInt(String(dlMax)) || 1000, uploadMax: parseInt(String(ulMax)) || 250, server });
            } catch {
              sendJson(res, 200, { downloadMax: 1000, uploadMax: 250, server: '' });
            }
          }
        },
        {
          method: 'PUT', path: '/api/system/speed-config',
          handler: async (req, res) => {
            try {
              const body = await import('../core/router.js').then(m => m.readJson<{ downloadMax: number; uploadMax: number; server?: string }>(req));
              // Ensure laubter config and speed section exist
              try { await ctx.uci.load('laubter'); } catch {
                // Config might not exist yet — create it
                const { execFile } = await import('node:child_process');
                const { promisify } = await import('node:util');
                const exec = promisify(execFile);
                await exec('touch', ['/etc/config/laubter']);
                ctx.uci.invalidate('laubter');
              }
              const dl = Math.round(Number(body.downloadMax));
              const ul = Math.round(Number(body.uploadMax));
              if (!(dl > 0 && dl <= 100000 && ul > 0 && ul <= 100000)) {
                sendJson(res, 400, { error: 'Speeds must be between 1 and 100000 Mbps' });
                return;
              }
              const server = String(body.server ?? '').trim();
              if (!/^\d{0,9}$/.test(server)) { sendJson(res, 400, { error: 'Invalid speed test server' }); return; }
              // get() returns undefined (it does not throw) when the section is missing
              if (!(await ctx.uci.get('laubter', 'speed'))) {
                await ctx.uci.addSection('laubter', 'speed', 'speed');
              }
              await ctx.uci.set('laubter', 'speed', 'download_max', String(dl));
              await ctx.uci.set('laubter', 'speed', 'upload_max', String(ul));
              if (body.server !== undefined) await ctx.uci.set('laubter', 'speed', 'server', server); // empty = automatic
              sendJson(res, 200, { status: 'ok' });
            } catch (err: any) {
              sendJson(res, 500, { error: err.message });
            }
          }
        }
      ],

      subscriptions: [
        { topic: 'system:metrics', interval: 2000, collect: collectMetrics }
      ]
    };
  }
};

export default plugin;
