/**
 * Cluster plugin — status of both routers and health of the shared gateway (VIP).
 * Each node reports on itself at /api/cluster/node (peer-signed) and polls the other.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { connect } from 'node:net';
import { hostname } from 'node:os';
import { promisify } from 'node:util';
import { clusterSecret, holdsVip, peerHeaders } from '../core/cluster.js';
import { sendJson } from '../core/router.js';
import { getLatestMetrics } from './system.js';
import type { Plugin, PluginContext, PluginRegistration } from '../types/plugin.js';

const exec = promisify(execFile);
const POLL_MS = 5000;
const STALE_MS = 20_000;

interface RoleEvent { at: string; role: string }
interface NodeStatus {
  name: string; ip: string; ts: number; holdsVip: boolean;
  keepalived: boolean; priority: number | null; wanOk: boolean; wanIp: string | null;
  lanLink: boolean; wanLink: boolean; dhcp: boolean; dns: boolean;
  release: string; uptime: number; load: number[];
  cpu: number | null; memPercent: number | null; temp: number | null;
  rxRate: number | null; txRate: number | null; conns: number | null;
  reservations: { count: number; hash: string }; events: RoleEvent[];
  sync: { at: number; text: string } | null; // only on the node that sends settings
}
interface Issue { level: 'critical' | 'warning'; text: string }

const ok = (file: string, args: string[], timeout = 4000) => exec(file, args, { timeout }).then(() => true, () => false);
const read = (path: string) => readFile(path, 'utf-8').then(s => s.trim(), () => '');
const running = (name: string) => ok('pidof', [name]);

function dnsUp(): Promise<boolean> {
  return new Promise(resolve => {
    const s = connect({ host: '127.0.0.1', port: 53 });
    const done = (v: boolean) => { s.destroy(); resolve(v); };
    s.setTimeout(1500, () => done(false)); s.on('connect', () => done(true)); s.on('error', () => done(false));
  });
}

async function reservations(ctx: PluginContext): Promise<{ count: number; hash: string }> {
  try {
    ctx.uci.invalidate('dhcp');
    const rows = (await ctx.uci.sections('dhcp', 'host'))
      .map(h => `${String(h.mac ?? '').toLowerCase()} ${h.ip ?? ''} ${h.name ?? ''}`).sort();
    return { count: rows.length, hash: createHash('sha256').update(rows.join('\n')).digest('hex').slice(0, 12) };
  } catch { return { count: 0, hash: '' }; }
}

async function roleEvents(): Promise<RoleEvent[]> {
  try {
    const { stdout } = await exec('logread', ['-e', 'ha-role'], { timeout: 4000 });
    return stdout.split('\n').map(l => l.match(/^(.*?\d{4}) .*ha-role: role: (\w+)/))
      .filter(m => !!m).slice(-8).reverse()
      .map(m => ({ at: new Date(`${m![1]} GMT`).toISOString(), role: m![2] }));
  } catch { return []; }
}

async function localStatus(ctx: PluginContext): Promise<NodeStatus> {
  const own = String(await ctx.uci.getValue('laubter', 'cluster', 'self').catch(() => undefined) ?? '');
  const m = getLatestMetrics();
  const wanStatus = await ctx.ubus.call<Record<string, any>>('network.interface.wan', 'status', {}).catch(() => ({} as Record<string, any>));
  const wanAddr: string | null = wanStatus['ipv4-address']?.[0]?.address ?? null;
  const [keepalived, dhcp, dns, wanOk, lan, wan, conf, rel, up, load, sync, res, events] = await Promise.all([
    running('keepalived'), running('dnsmasq'), dnsUp(), ok('/etc/keepalived/wan_check.sh', []),
    read('/sys/class/net/eth0/carrier'), read('/sys/class/net/eth1/carrier'),
    read('/etc/keepalived/keepalived.conf'), read('/etc/openwrt_release'), read('/proc/uptime'), read('/proc/loadavg'), read('/tmp/laubter-sync'),
    reservations(ctx), roleEvents(),
  ]);
  const prio = conf.match(/^\s*priority\s+(\d+)/m);
  return {
    name: hostname(), ip: own, ts: Date.now(), holdsVip: holdsVip(), keepalived,
    priority: prio ? Number(prio[1]) : null, wanOk, lanLink: lan === '1', wanLink: wan === '1',
    wanIp: wanAddr, dhcp, dns,
    release: rel.match(/DISTRIB_RELEASE='([^']*)'/)?.[1] ?? '', uptime: Math.floor(parseFloat(up) || 0),
    load: load.split(' ').slice(0, 3).map(Number),
    cpu: m?.cpu ?? null, memPercent: m?.memPercent ?? null, temp: m?.temp ?? null,
    rxRate: m?.rxRate ?? null, txRate: m?.txRate ?? null, conns: m?.conns ?? null,
    reservations: res, events,
    sync: sync ? { at: Number(sync.split(' ')[0]) * 1000, text: sync.slice(sync.indexOf(' ') + 1) } : null,
  };
}

/** Judge the cluster from what was actually measured on each node */
export function assess(self: NodeStatus, peer: NodeStatus | null, peerError: string): { state: string; issues: Issue[] } {
  const issues: Issue[] = [];
  const add = (level: Issue['level'], text: string) => issues.push({ level, text });
  const nodes = peer ? [self, peer] : [self];
  const holders = nodes.filter(n => n.holdsVip);
  if (holders.length > 1) add('critical', 'Split brain: both routers hold the gateway address');
  if (holders.length === 0) add('critical', peer ? 'No router holds the gateway address' : 'This router does not hold the gateway address, and the other one is unreachable');
  if (!peer) add('warning', `Other router unreachable (${peerError || 'no answer'}): no failover available`);
  for (const n of nodes) {
    if (!n.keepalived) add('critical', `${n.name}: keepalived is not running`);
    if (!n.wanLink) add('warning', `${n.name}: WAN cable disconnected`);
    else if (!n.wanOk) add('warning', `${n.name}: no answer from the ISP (WAN up, upstream silent)`);
    if (!n.dns) add(n.holdsVip ? 'critical' : 'warning', `${n.name}: DNS is not answering`);
    if (n.holdsVip && n.sync) {
      if (!n.sync.text.startsWith('ok')) add('warning', `Settings sync to the standby failed (${n.sync.text.replace(/^fail: /, '')})`);
      else if (Date.now() - n.sync.at > 20 * 60_000) add('warning', 'Settings sync has not run for over 20 minutes');
    }
    if (n.holdsVip && !n.dhcp) add('critical', `${n.name}: active, but DHCP is not running`);
    if (!n.holdsVip && n.dhcp) add('critical', `${n.name}: on standby, but DHCP is running`);
  }
  if (peer) {
    if (self.reservations.hash !== peer.reservations.hash) add('warning', `DHCP reservations differ (${self.name}: ${self.reservations.count}, ${peer.name}: ${peer.reservations.count})`);
    if (self.release !== peer.release) add('warning', `OpenWrt versions differ (${self.release} and ${peer.release})`);
    // The routers are equal: the active one keeps the gateway until its internet fails
    if (self.priority !== peer.priority) add('warning', `Keepalived priorities differ (${self.name}: ${self.priority}, ${peer.name}: ${peer.priority}): one router is preferred`);
  }
  return { state: issues.some(i => i.level === 'critical') ? 'critical' : issues.length ? 'degraded' : 'healthy', issues };
}

const plugin: Plugin = {
  manifest: { name: 'cluster', version: '1.0.0', description: 'VIP cluster health and both routers', dependencies: ['system'] },

  async setup(ctx: PluginContext): Promise<PluginRegistration> {
    const get = async (o: string) => { try { return String(await ctx.uci.getValue('laubter', 'cluster', o) ?? ''); } catch { return ''; } };
    const vip = await get('vip'), peerIp = await get('peer');
    const configured = !!(vip && peerIp && clusterSecret);

    let self: NodeStatus | null = null;
    let peer: NodeStatus | null = null, peerAt = 0, peerError = 'not polled yet', busy = false;

    async function poll(): Promise<void> {
      if (!configured || busy) return;
      busy = true;
      try {
        self = await localStatus(ctx);
        const path = '/api/cluster/node';
        const res = await fetch(`http://${peerIp}:3001${path}`, { headers: peerHeaders('GET', path), signal: AbortSignal.timeout(3500) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        peer = await res.json() as NodeStatus; peerAt = Date.now(); peerError = '';
      } catch (err: any) {
        peerError = err?.name === 'TimeoutError' ? 'timed out' : String(err?.cause?.code ?? err?.message ?? err);
      } finally { busy = false; }
    }
    void poll();

    return {
      collectors: [{ name: 'poll', interval: POLL_MS, run: poll }],
      routes: [
        {
          method: 'GET', path: '/api/cluster/node',
          handler: async (_req, res) => {
            if (!configured) return sendJson(res, 404, { error: 'cluster not configured' });
            sendJson(res, 200, await localStatus(ctx));
          }
        },
        {
          method: 'GET', path: '/api/cluster',
          handler: async (_req, res) => {
            if (!configured) return sendJson(res, 200, { configured: false });
            self ??= await localStatus(ctx);
            // Both come from the same poll: mixing ages would fake a split brain during a switchover
            const live = peer && !peerError && Date.now() - peerAt < STALE_MS ? peer : null;
            sendJson(res, 200, {
              configured: true, vip, servedBy: self.name, ...assess(self, live, peerError),
              nodes: [
                { ...self, reachable: true },
                live ? { ...live, reachable: true } : { ...(peer ?? { name: peerIp }), ip: peerIp, reachable: false, holdsVip: false, lastSeen: peerAt || null },
              ],
            });
          }
        },
      ],
    };
  }
};
export default plugin;
