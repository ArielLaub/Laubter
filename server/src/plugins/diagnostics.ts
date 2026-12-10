/**
 * Diagnostics plugin — speed test, ping, traceroute, DNS lookup.
 *
 * WAN speed: Ookla Speedtest CLI, human-readable with --progress=yes, parsed for live updates.
 * LAN speed: Server serves data for browser-based measurement.
 * Network tools: ping, traceroute, nslookup via child_process, streamed over WS.
 */

import { sendJson } from '../core/router.js';
import { spawn, execFile } from 'node:child_process';
import type { Plugin, PluginContext, PluginRegistration, Route } from '../types/plugin.js';

const SPEEDTEST_BIN = process.env.SPEEDTEST_BIN ?? '/usr/local/bin/speedtest';

interface SpeedTestState {
  running: boolean;
  phase: 'idle' | 'ping' | 'download' | 'upload' | 'done' | 'error';
  download: number;
  upload: number;
  ping: number;
  jitter: number;
  downloadProgress: number;
  uploadProgress: number;
  downloadLatency: number;
  uploadLatency: number;
  progress: number;   // overall 0-100
  error?: string;
  server?: string;
  isp?: string;
  externalIp?: string;
  resultUrl?: string;
  packetLoss?: number;
  installed: boolean;
}

let speedState: SpeedTestState = {
  running: false, phase: 'idle', download: 0, upload: 0, ping: 0, jitter: 0,
  downloadProgress: 0, uploadProgress: 0, downloadLatency: 0, uploadLatency: 0,
  progress: 0, installed: true
};

function checkInstalled(): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(SPEEDTEST_BIN, ['--version'], (err) => resolve(!err));
  });
}

// Nearby servers for the Settings picker. Automatic picks the lowest ping, which can be
// a server that cannot fill the line (e.g. one on the ISP's own network)
interface SpeedServer { id: string; name: string; location: string }
let serversCache: { at: number; list: SpeedServer[] } | null = null;
function listServers(): Promise<SpeedServer[]> {
  if (serversCache && Date.now() - serversCache.at < 10 * 60_000) return Promise.resolve(serversCache.list);
  return new Promise((resolve, reject) => {
    execFile(SPEEDTEST_BIN, ['-L', '-f', 'json', '--accept-license', '--accept-gdpr'], { timeout: 30000 }, (err, stdout) => {
      if (err) { reject(err); return; }
      try {
        const list = (JSON.parse(stdout).servers ?? []).map((x: any) => ({
          id: String(x.id), name: String(x.name ?? ''), location: [x.location, x.country].filter(Boolean).join(', '),
        }));
        serversCache = { at: Date.now(), list };
        resolve(list);
      } catch (e) { reject(e); }
    });
  });
}

function runWanSpeedTest(ws: PluginContext['ws'], log: (msg: string) => void, serverId = ''): void {
  if (speedState.running) return;
  speedState = {
    running: true, phase: 'ping', download: 0, upload: 0, ping: 0, jitter: 0,
    downloadProgress: 0, uploadProgress: 0, downloadLatency: 0, uploadLatency: 0,
    progress: 0, installed: true
  };
  ws.push('diagnostics:speedtest', speedState);

  const proc = spawn(SPEEDTEST_BIN, [
    '--progress=yes', '--accept-license', '--accept-gdpr', ...(serverId ? ['-s', serverId] : [])
  ], { stdio: ['ignore', 'pipe', 'pipe'] });

  let fullOutput = '';

  // Parse human-readable progress lines:
  //   "   Download:   937.74 Mbps [===-                ] 24%   - latency: 8.40 ms"
  //   "   Upload:   248.60 Mbps [====\               ] 22%   - latency: 9.68 ms"
  //   "      Server: Partner Communications - Petah Tikva (id: 14215)"
  //   "         ISP: Partner Communications"
  //   "Idle Latency:     2.97 ms   (jitter: 0.11ms, ...)"

  const handleOutput = (chunk: Buffer) => {
    // \r splits progress updates on same line
    const parts = chunk.toString().split(/\r|\n/);
    for (const raw of parts) {
      const line = raw.trim();
      if (!line) continue;
      fullOutput += line + '\n';

      // Server
      const serverMatch = line.match(/Server:\s+(.+?)(?:\s+\(id:|\s*$)/);
      if (serverMatch) {
        speedState.server = serverMatch[1].trim();
      }

      // ISP
      const ispMatch = line.match(/ISP:\s+(.+)/);
      if (ispMatch) speedState.isp = ispMatch[1].trim();

      // Idle Latency (ping phase)
      const pingMatch = line.match(/Idle Latency:\s+([\d.]+)\s*ms\s+\(jitter:\s+([\d.]+)ms/);
      if (pingMatch) {
        speedState.phase = 'ping';
        speedState.ping = parseFloat(pingMatch[1]);
        speedState.jitter = parseFloat(pingMatch[2]);
        speedState.progress = 5;
        ws.push('diagnostics:speedtest', speedState);
        continue;
      }

      // Download progress
      const dlMatch = line.match(/Download:\s+([\d.]+)\s*Mbps.*?(\d+)%(?:.*?latency:\s+([\d.]+)\s*ms)?/);
      if (dlMatch) {
        speedState.phase = 'download';
        speedState.download = parseFloat(dlMatch[1]);
        speedState.downloadProgress = parseInt(dlMatch[2]);
        if (dlMatch[3]) speedState.downloadLatency = parseFloat(dlMatch[3]);
        speedState.progress = 5 + (speedState.downloadProgress / 100) * 45;
        ws.push('diagnostics:speedtest', speedState);
        continue;
      }

      // Upload progress
      const ulMatch = line.match(/Upload:\s+([\d.]+)\s*Mbps.*?(\d+)%(?:.*?latency:\s+([\d.]+)\s*ms)?/);
      if (ulMatch) {
        speedState.phase = 'upload';
        speedState.upload = parseFloat(ulMatch[1]);
        speedState.uploadProgress = parseInt(ulMatch[2]);
        if (ulMatch[3]) speedState.uploadLatency = parseFloat(ulMatch[3]);
        speedState.progress = 50 + (speedState.uploadProgress / 100) * 45;
        ws.push('diagnostics:speedtest', speedState);
        continue;
      }

      // Download final (no progress bar, has "data used")
      const dlFinal = line.match(/Download:\s+([\d.]+)\s*Mbps\s+\(data used:/);
      if (dlFinal) {
        speedState.download = parseFloat(dlFinal[1]);
        speedState.downloadProgress = 100;
        speedState.progress = 50;
        ws.push('diagnostics:speedtest', speedState);
        continue;
      }

      // Upload final
      const ulFinal = line.match(/Upload:\s+([\d.]+)\s*Mbps\s+\(data used:/);
      if (ulFinal) {
        speedState.upload = parseFloat(ulFinal[1]);
        speedState.uploadProgress = 100;
        speedState.progress = 95;
        ws.push('diagnostics:speedtest', speedState);
        continue;
      }

      // Packet Loss
      const plMatch = line.match(/Packet Loss:\s+([\d.]+)%/);
      if (plMatch) speedState.packetLoss = parseFloat(plMatch[1]);

      // Result URL
      const urlMatch = line.match(/Result URL:\s+(https:\/\/\S+)/);
      if (urlMatch) speedState.resultUrl = urlMatch[1];
    }
  };

  proc.stdout.on('data', handleOutput);
  proc.stderr.on('data', handleOutput);

  proc.on('close', (code) => {
    if (code === 0 && speedState.download > 0) {
      speedState.phase = 'done';
      speedState.progress = 100;
      log(`Speed test done: DL ${speedState.download.toFixed(1)} UL ${speedState.upload.toFixed(1)} Mbps, ping ${speedState.ping.toFixed(1)}ms`);
    } else if (speedState.phase !== 'done') {
      speedState.phase = 'error';
      speedState.error = `Speedtest exited with code ${code}`;
      log(`Speed test error: code ${code}`);
    }
    speedState.running = false;
    ws.push('diagnostics:speedtest', speedState);
  });

  proc.on('error', (err) => {
    speedState.phase = 'error';
    speedState.running = false;
    speedState.error = `Failed to start: ${err.message}`;
    ws.push('diagnostics:speedtest', speedState);
  });

  setTimeout(() => {
    if (speedState.running) {
      try { proc.kill(); } catch {}
      speedState.phase = 'error';
      speedState.running = false;
      speedState.error = 'Timed out after 90 seconds';
      ws.push('diagnostics:speedtest', speedState);
    }
  }, 90000);
}

// --- Network tools ---

function streamCommand(ws: PluginContext['ws'], topic: string, cmd: string, args: string[]): void {
  const proc = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  const send = (line: string) => { output += line + '\n'; ws.push(topic, { running: true, line, output }); };
  let buf = '';
  const onData = (chunk: Buffer) => {
    buf += chunk.toString();
    const lines = buf.split('\n');
    buf = lines.pop() ?? '';
    for (const line of lines) if (line.trim()) send(line);
  };
  proc.stdout.on('data', onData);
  proc.stderr.on('data', onData);
  proc.on('close', (code) => { if (buf.trim()) send(buf); ws.push(topic, { running: false, output, code }); });
  proc.on('error', (err) => { ws.push(topic, { running: false, output, error: String(err) }); });
  setTimeout(() => { try { proc.kill(); } catch {} }, 30000);
}

// --- LAN speed test ---

const LAN_CHUNK = Buffer.alloc(1024 * 1024, 0x42);

// --- Plugin ---

const plugin: Plugin = {
  manifest: { name: 'diagnostics', version: '1.4.0', description: 'Speed test, ping, traceroute, DNS lookup' },

  async setup(ctx: PluginContext): Promise<PluginRegistration> {
    const installed = await checkInstalled();
    speedState.installed = installed;
    ctx.log(installed ? 'Ookla Speedtest CLI found' : `Ookla Speedtest CLI not found at ${SPEEDTEST_BIN}`);

    const routes: Route[] = [
      {
        method: 'POST', path: '/api/diagnostics/speedtest/start',
        handler: async (_req, res) => {
          if (!speedState.installed) { sendJson(res, 501, { error: 'Speedtest CLI not installed' }); return; }
          if (speedState.running) { sendJson(res, 409, { error: 'Test already running' }); return; }
          const server = String(await ctx.uci.getValue('laubter', 'speed', 'server').catch(() => undefined) ?? '');
          runWanSpeedTest(ctx.ws, ctx.log, /^\d{1,9}$/.test(server) ? server : '');
          sendJson(res, 200, { status: 'started' });
        }
      },
      {
        method: 'GET', path: '/api/diagnostics/speedtest/servers',
        handler: async (_req, res) => {
          try { sendJson(res, 200, { servers: await listServers() }); }
          catch (e) { sendJson(res, 502, { error: `Could not list servers: ${String(e).slice(0, 200)}` }); }
        }
      },
      { method: 'GET', path: '/api/diagnostics/speedtest/status', handler: (_req, res) => { sendJson(res, 200, speedState); } },
      {
        method: 'GET', path: '/api/diagnostics/lan/download',
        handler: (req, res) => {
          const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
          const bytes = Math.min(500_000_000, parseInt(url.searchParams.get('bytes') ?? '100000000'));
          const chunks = Math.ceil(bytes / LAN_CHUNK.length);
          res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(chunks * LAN_CHUNK.length), 'Cache-Control': 'no-store' });
          let i = 0;
          const writeNext = () => { let ok = true; while (i < chunks && ok) { ok = res.write(LAN_CHUNK); i++; } if (i < chunks) res.once('drain', writeNext); else res.end(); };
          writeNext();
        }
      },
      {
        method: 'POST', path: '/api/diagnostics/lan/upload',
        handler: (req, res) => { let n = 0; req.on('data', (c: Buffer) => { n += c.length; }); req.on('end', () => { sendJson(res, 200, { received: n }); }); }
      },
      {
        method: 'POST', path: '/api/diagnostics/ping',
        handler: async (req, res) => { const b = await readBody(req); const h = b.host?.replace(/[^a-zA-Z0-9.\-:]/g, ''); const c = Math.min(20, parseInt(b.count) || 4); if (!h) { sendJson(res, 400, { error: 'host required' }); return; } sendJson(res, 200, { status: 'started' }); streamCommand(ctx.ws, 'diagnostics:ping', 'ping', ['-c', String(c), h]); }
      },
      {
        method: 'POST', path: '/api/diagnostics/traceroute',
        handler: async (req, res) => { const b = await readBody(req); const h = b.host?.replace(/[^a-zA-Z0-9.\-:]/g, ''); if (!h) { sendJson(res, 400, { error: 'host required' }); return; } sendJson(res, 200, { status: 'started' }); streamCommand(ctx.ws, 'diagnostics:traceroute', 'traceroute', ['-m', '20', '-w', '3', h]); }
      },
      {
        method: 'POST', path: '/api/diagnostics/nslookup',
        handler: async (req, res) => { const b = await readBody(req); const h = b.host?.replace(/[^a-zA-Z0-9.\-:]/g, ''); if (!h) { sendJson(res, 400, { error: 'host required' }); return; } sendJson(res, 200, { status: 'started' }); streamCommand(ctx.ws, 'diagnostics:nslookup', 'nslookup', [h]); }
      },
    ];

    return {
      routes,
      subscriptions: [
        { topic: 'diagnostics:speedtest', interval: 0, collect: () => speedState },
        { topic: 'diagnostics:ping', interval: 0, collect: () => ({}) },
        { topic: 'diagnostics:traceroute', interval: 0, collect: () => ({}) },
        { topic: 'diagnostics:nslookup', interval: 0, collect: () => ({}) },
      ]
    };
  }
};

function readBody(req: import('node:http').IncomingMessage): Promise<any> {
  return new Promise((resolve) => { let d = ''; req.on('data', (c) => { d += c; }); req.on('end', () => { try { resolve(JSON.parse(d)); } catch { resolve({}); } }); });
}

export default plugin;
