/**
 * MQTT plugin — publishes router stats to Home Assistant via MQTT discovery.
 *
 * Replaces the sensor half of v1's laubter-mqtt-pub. Topics and unique_ids are
 * kept identical to v1 (`<prefix>/sensor/<id>`, `laubter_<id>`) so existing HA
 * entities, dashboards and history carry over. Presence is intentionally not
 * published (handled in HA by Bluetooth proxies).
 *
 * Config: uci laubter.mqtt.{enabled,broker,port,username,prefix,interval}
 * Password: /etc/laubter_mqtt_secret (0600), never returned by the API.
 */

import { readFile, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import mqtt, { type MqttClient } from 'mqtt';
import { isActive } from '../core/cluster.js';
import { sendJson, readJson } from '../core/router.js';
import { getLatestMetrics } from './system.js';
import type { Plugin, PluginContext, PluginRegistration } from '../types/plugin.js';

const exec = promisify(execFile);
const PASS_FILE = '/etc/laubter_mqtt_secret';
const AG_BASE = 'http://127.0.0.1:3080';
const PING_TARGET = '1.1.1.1';
const PUBLIC_IP_URL = 'https://api.ipify.org'; // same source as the VPN page
const PUBLIC_IP_TTL = 5 * 60_000;

/** Discovery topics of entities older versions published that no longer exist. */
const RETIRED_DISCOVERY = [
  'homeassistant/sensor/laubter_speedtest_download/config',
  'homeassistant/sensor/laubter_speedtest_upload/config',
  'homeassistant/sensor/laubter_speedtest_ping/config',
];

interface MqttConfig {
  enabled: boolean;
  broker: string;
  port: number;
  username: string;
  password: string;
  prefix: string;
  interval: number; // seconds
}

type Component = 'sensor' | 'binary_sensor';

interface EntityDef {
  id: string;
  component: Component;
  name: string;
  unit?: string;
  deviceClass?: string;
  stateClass?: 'measurement' | 'total_increasing';
  icon?: string;
  entityCategory?: 'diagnostic';
  precision?: number;
}

// v1 entities first (ids must not change), then v2 additions.
// Units deliberately match v1 ("Mbps", not HA's "Mbit/s") so HA doesn't flag a
// unit change on the existing statistics.
const ENTITIES: EntityDef[] = [
  { id: 'cpu', component: 'sensor', name: 'CPU Usage', unit: '%', stateClass: 'measurement', icon: 'mdi:cpu-64-bit' },
  { id: 'memory', component: 'sensor', name: 'Memory Usage', unit: '%', stateClass: 'measurement', icon: 'mdi:memory' },
  { id: 'temperature', component: 'sensor', name: 'Temperature', unit: '°C', deviceClass: 'temperature', stateClass: 'measurement', precision: 1 },
  { id: 'download', component: 'sensor', name: 'Download Speed', unit: 'Mbps', stateClass: 'measurement', icon: 'mdi:download', precision: 2 },
  { id: 'upload', component: 'sensor', name: 'Upload Speed', unit: 'Mbps', stateClass: 'measurement', icon: 'mdi:upload', precision: 2 },
  { id: 'connections', component: 'sensor', name: 'Active Connections', stateClass: 'measurement', icon: 'mdi:lan-connect' },
  { id: 'clients', component: 'sensor', name: 'Connected Clients', stateClass: 'measurement', icon: 'mdi:devices' },
  { id: 'vpn_peers', component: 'sensor', name: 'VPN Peers', icon: 'mdi:vpn' },
  { id: 'dns_queries', component: 'sensor', name: 'DNS Queries (24h)', stateClass: 'measurement', icon: 'mdi:dns' },
  { id: 'dns_blocked', component: 'sensor', name: 'DNS Blocked (24h)', stateClass: 'measurement', icon: 'mdi:shield-check' },

  // WAN / internet
  { id: 'wan', component: 'binary_sensor', name: 'WAN', deviceClass: 'connectivity' },
  { id: 'internet', component: 'binary_sensor', name: 'Internet', deviceClass: 'connectivity' },
  { id: 'latency', component: 'sensor', name: 'Internet Latency', unit: 'ms', deviceClass: 'duration', stateClass: 'measurement', icon: 'mdi:timer-outline', precision: 1 },
  { id: 'public_ip', component: 'sensor', name: 'Public IP', icon: 'mdi:earth' },
  { id: 'wan_ip', component: 'sensor', name: 'WAN IP', icon: 'mdi:ip-network', entityCategory: 'diagnostic' },
  { id: 'last_boot', component: 'sensor', name: 'Last Boot', deviceClass: 'timestamp', entityCategory: 'diagnostic' },

  // Traffic totals (WAN interface counters; total_increasing handles reboot resets)
  { id: 'wan_rx_total', component: 'sensor', name: 'WAN Downloaded', unit: 'GB', deviceClass: 'data_size', stateClass: 'total_increasing', icon: 'mdi:download-network', precision: 2 },
  { id: 'wan_tx_total', component: 'sensor', name: 'WAN Uploaded', unit: 'GB', deviceClass: 'data_size', stateClass: 'total_increasing', icon: 'mdi:upload-network', precision: 2 },

];

const DEVICE = {
  name: 'Laubter Router',
  identifiers: ['laubter_router'],
  manufacturer: 'OpenWrt',
  model: 'NanoPi R5C',
  sw_version: 'Laubter v2',
};

// --- Data collection ---------------------------------------------------------

async function readNum(path: string): Promise<number> {
  try { return parseInt((await readFile(path, 'utf-8')).trim()) || 0; } catch { return 0; }
}

async function countDhcpClients(): Promise<number> {
  try {
    return (await readFile('/tmp/dhcp.leases', 'utf-8')).split('\n').filter(l => l.trim()).length;
  } catch { return 0; }
}

async function vpnPeers(): Promise<string> {
  try {
    const { stdout } = await exec('wg', ['show', 'wg0', 'dump'], { timeout: 5000 });
    const peers = stdout.trim().split('\n').slice(1).filter(Boolean);
    const now = Date.now() / 1000;
    const online = peers.filter(l => {
      const hs = parseInt(l.split('\t')[4]) || 0;
      return hs > 0 && now - hs < 180;
    }).length;
    return `${online}/${peers.length}`;
  } catch { return '0/0'; }
}

async function adguardStats(): Promise<{ queries: number; blocked: number } | null> {
  try {
    const { stdout } = await exec('curl', ['-sf', '--max-time', '4', `${AG_BASE}/control/stats`], { timeout: 5000 });
    const s = JSON.parse(stdout);
    return { queries: s.num_dns_queries ?? 0, blocked: s.num_blocked_filtering ?? 0 };
  } catch { return null; }
}

async function pingLatency(): Promise<number | null> {
  try {
    const { stdout } = await exec('ping', ['-c', '1', '-W', '2', PING_TARGET], { timeout: 4000 });
    const m = stdout.match(/time[=<]([\d.]+)\s*ms/);
    return m ? parseFloat(m[1]) : null;
  } catch { return null; }
}

async function wanStatus(ctx: PluginContext): Promise<{ up: boolean; ip: string; device: string }> {
  try {
    const s = await ctx.ubus.call<Record<string, any>>('network.interface.wan', 'status', {});
    return {
      up: !!s.up,
      ip: s['ipv4-address']?.[0]?.address ?? '',
      device: s.l3_device ?? s.device ?? 'eth1',
    };
  } catch {
    return { up: false, ip: '', device: 'eth1' };
  }
}

let publicIpCache = { ip: '', at: 0 };
async function publicIp(): Promise<string> {
  if (publicIpCache.ip && Date.now() - publicIpCache.at < PUBLIC_IP_TTL) return publicIpCache.ip;
  try {
    const { stdout } = await exec('curl', ['-sf', '--max-time', '5', PUBLIC_IP_URL], { timeout: 7000 });
    const ip = stdout.trim();
    if (/^[\d.:a-fA-F]+$/.test(ip)) publicIpCache = { ip, at: Date.now() };
  } catch { /* keep last known */ }
  return publicIpCache.ip;
}

/**
 * WAN throughput averaged over the whole publish interval (not a 2s snapshot),
 * so bursts between publishes are reflected in the value HA receives.
 */
let prevCounters: { rx: number; tx: number; at: number } | null = null;
function wanRates(rx: number, tx: number): { down: number; up: number } | null {
  const now = Date.now();
  const prev = prevCounters;
  prevCounters = { rx, tx, at: now };
  if (!prev) return null;
  const dt = (now - prev.at) / 1000;
  if (dt <= 0 || rx < prev.rx || tx < prev.tx) return null; // counter reset / reboot
  return { down: (rx - prev.rx) / dt, up: (tx - prev.tx) / dt };
}

async function bootTime(): Promise<string> {
  try {
    const up = parseFloat((await readFile('/proc/uptime', 'utf-8')).split(' ')[0]);
    // Round to the minute so the value doesn't jitter between publishes
    const boot = Math.round((Date.now() / 1000 - up) / 60) * 60;
    return new Date(boot * 1000).toISOString();
  } catch { return ''; }
}

const fixed = (n: number, digits: number) => n.toFixed(digits);
const toMbps = (bytesPerSec: number) => (bytesPerSec * 8) / 1_000_000;
const toGB = (bytes: number) => bytes / 1_000_000_000;

/** Gather every state value keyed by entity id. Missing sources are omitted. */
async function collectStates(ctx: PluginContext): Promise<Record<string, string>> {
  const out: Record<string, string> = {};

  const m = getLatestMetrics();
  if (m) {
    out.cpu = String(m.cpu);
    out.memory = String(m.memPercent);
    out.temperature = fixed(m.temp, 1);
    out.connections = String(m.conns);
  }

  const [clients, peers, agh, latency, wan, boot, pubIp] = await Promise.all([
    countDhcpClients(), vpnPeers(), adguardStats(), pingLatency(), wanStatus(ctx), bootTime(), publicIp(),
  ]);

  out.clients = String(clients);
  out.vpn_peers = peers;
  if (agh) {
    out.dns_queries = String(agh.queries);
    out.dns_blocked = String(agh.blocked);
  }

  out.wan = wan.up ? 'ON' : 'OFF';
  out.wan_ip = wan.ip || 'unknown';
  if (pubIp) out.public_ip = pubIp;
  out.internet = latency !== null ? 'ON' : 'OFF';
  if (latency !== null) out.latency = fixed(latency, 1);
  if (boot) out.last_boot = boot;

  const [rx, tx] = await Promise.all([
    readNum(`/sys/class/net/${wan.device}/statistics/rx_bytes`),
    readNum(`/sys/class/net/${wan.device}/statistics/tx_bytes`),
  ]);
  if (rx > 0) out.wan_rx_total = fixed(toGB(rx), 3);
  if (tx > 0) out.wan_tx_total = fixed(toGB(tx), 3);

  const rates = rx > 0 ? wanRates(rx, tx) : null;
  if (rates) {
    out.download = fixed(toMbps(rates.down), 2);
    out.upload = fixed(toMbps(rates.up), 2);
  } else if (m) {
    // First publish after start: fall back to the system plugin's 2s sample
    out.download = fixed(toMbps(m.rxRate), 2);
    out.upload = fixed(toMbps(m.txRate), 2);
  }

  return out;
}

// --- Config ------------------------------------------------------------------

async function loadConfig(ctx: PluginContext): Promise<MqttConfig> {
  ctx.uci.invalidate('laubter'); // file may have been edited outside v2
  const get = async (opt: string) => {
    try { return await ctx.uci.getValue('laubter', 'mqtt', opt); } catch { return undefined; }
  };
  let password = '';
  try { password = (await readFile(PASS_FILE, 'utf-8')).trim(); } catch { /* none */ }
  return {
    enabled: String(await get('enabled') ?? '0') === '1',
    broker: String(await get('broker') ?? ''),
    port: parseInt(String(await get('port') ?? '1883')) || 1883,
    username: String(await get('username') ?? ''),
    password,
    prefix: String(await get('prefix') ?? 'router'),
    interval: Math.max(5, parseInt(String(await get('interval') ?? '10')) || 10),
  };
}

// --- Publisher ---------------------------------------------------------------

class Publisher {
  private client: MqttClient | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  cfg: MqttConfig | null = null;
  lastPublish = 0;
  lastError = '';
  lastStates: Record<string, string> = {};

  constructor(private ctx: PluginContext) {}

  get running(): boolean { return !!this.client; }
  get connected(): boolean { return !!this.client?.connected; }

  private availabilityTopic(): string { return `${this.cfg!.prefix}/status`; }

  async start(): Promise<void> {
    await this.stop();
    const cfg = this.cfg = await loadConfig(this.ctx);
    if (!isActive()) return; // only the VIP holder talks to Home Assistant
    if (!cfg.enabled || !cfg.broker) {
      this.ctx.log(cfg.enabled ? 'MQTT enabled but no broker set' : 'MQTT disabled');
      return;
    }

    const client = this.client = mqtt.connect({
      host: cfg.broker,
      port: cfg.port,
      username: cfg.username || undefined,
      password: cfg.password || undefined,
      clientId: `laubter-v2-${Math.random().toString(16).slice(2, 8)}`,
      reconnectPeriod: 10_000,
      connectTimeout: 10_000,
      will: { topic: this.availabilityTopic(), payload: Buffer.from('offline'), retain: true, qos: 1 },
    });

    client.on('connect', () => {
      this.lastError = '';
      this.ctx.log(`connected to ${cfg.broker}:${cfg.port}`);
      client.publish(this.availabilityTopic(), 'online', { retain: true, qos: 1 });
      this.publishDiscovery();
      client.subscribe('homeassistant/status');
      void this.publishStates();
    });
    // HA re-announces itself on restart; re-send discovery so entities reappear
    client.on('message', (topic, payload) => {
      if (topic === 'homeassistant/status' && payload.toString() === 'online') {
        setTimeout(() => this.publishDiscovery(), 2000 + Math.random() * 3000);
      }
    });
    client.on('error', (err) => {
      this.lastError = err.message;
      this.ctx.log(`error: ${err.message}`);
    });

    this.timer = setInterval(() => { void this.publishStates(); }, cfg.interval * 1000);
  }

  /** announce=false on a role change: the other node is already publishing 'online' */
  async stop(announce = true): Promise<void> {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    const client = this.client;
    this.client = null;
    if (client) {
      if (announce && client.connected && this.cfg) {
        await client.publishAsync(this.availabilityTopic(), 'offline', { retain: true, qos: 1 }).catch(() => {});
      }
      await client.endAsync().catch(() => {});
    }
  }

  private publishDiscovery(): void {
    const client = this.client, cfg = this.cfg;
    if (!client?.connected || !cfg) return;
    for (const e of ENTITIES) {
      const payload: Record<string, unknown> = {
        name: e.name,
        unique_id: `laubter_${e.id}`,
        state_topic: `${cfg.prefix}/sensor/${e.id}`,
        availability_topic: this.availabilityTopic(),
        device: DEVICE,
      };
      if (e.unit) payload.unit_of_measurement = e.unit;
      if (e.deviceClass) payload.device_class = e.deviceClass;
      if (e.stateClass) payload.state_class = e.stateClass;
      if (e.icon) payload.icon = e.icon;
      if (e.entityCategory) payload.entity_category = e.entityCategory;
      if (e.precision !== undefined) payload.suggested_display_precision = e.precision;
      client.publish(`homeassistant/${e.component}/laubter_${e.id}/config`, JSON.stringify(payload), { retain: true, qos: 1 });
    }
    // An empty retained config tells HA to delete the entity
    for (const topic of RETIRED_DISCOVERY) client.publish(topic, '', { retain: true, qos: 1 });
  }

  async publishStates(): Promise<void> {
    const client = this.client, cfg = this.cfg;
    if (!client?.connected || !cfg) return;
    try {
      const states = await collectStates(this.ctx);
      this.lastStates = states;
      // Repeated because a dead node's late LWT ('offline') may land after our first 'online'
      client.publish(this.availabilityTopic(), 'online', { retain: true });
      for (const [id, value] of Object.entries(states)) {
        // Retain slow-changing values so HA has them right after a restart
        const retain = id === 'wan_ip' || id === 'public_ip' || id === 'last_boot';
        client.publish(`${cfg.prefix}/sensor/${id}`, value, { retain });
      }

      this.lastPublish = Date.now();
    } catch (err: any) {
      this.lastError = err?.message ?? String(err);
    }
  }
}

// --- Plugin ------------------------------------------------------------------

const plugin: Plugin = {
  manifest: { name: 'mqtt', version: '2.0.0', description: 'Publish router stats to Home Assistant over MQTT', dependencies: ['system'] },

  async setup(ctx: PluginContext): Promise<PluginRegistration> {
    const pub = new Publisher(ctx);
    // Don't block server startup on the broker
    setTimeout(() => { pub.start().catch(err => ctx.log(`start failed: ${err}`)); }, 3000);

    // Follow the VIP
    let wasActive = isActive();
    setInterval(() => {
      const active = isActive();
      if (active === wasActive) return;
      wasActive = active;
      ctx.log(active ? 'VIP gained, publishing' : 'VIP lost, publishing stopped');
      (active ? pub.start() : pub.stop(false)).catch(err => ctx.log(`role change failed: ${err}`));
    }, 2000);

    // No signal handler needed: on process exit the socket closes and the
    // broker publishes the LWT ('offline'), marking all entities unavailable.

    return {
      routes: [
        {
          method: 'GET', path: '/api/mqtt/config',
          handler: async (_req, res) => {
            const cfg = await loadConfig(ctx);
            sendJson(res, 200, {
              enabled: cfg.enabled, broker: cfg.broker, port: cfg.port, username: cfg.username,
              hasPassword: !!cfg.password, prefix: cfg.prefix, interval: cfg.interval,
            });
          }
        },
        {
          method: 'PUT', path: '/api/mqtt/config',
          handler: async (req, res) => {
            try {
              const body = await readJson<Partial<{ enabled: boolean; broker: string; port: number; username: string; password: string; prefix: string; interval: number }>>(req);
              ctx.uci.invalidate('laubter');
              if (!(await ctx.uci.get('laubter', 'mqtt'))) await ctx.uci.addSection('laubter', 'mqtt', 'mqtt');
              const set = (opt: string, v: unknown) => ctx.uci.set('laubter', 'mqtt', opt, String(v));
              if (body.enabled !== undefined) await set('enabled', body.enabled ? '1' : '0');
              if (body.broker !== undefined) await set('broker', body.broker.trim());
              if (body.port !== undefined) await set('port', body.port);
              if (body.username !== undefined) await set('username', body.username.trim());
              if (body.prefix !== undefined && body.prefix.trim()) await set('prefix', body.prefix.trim());
              if (body.interval !== undefined) await set('interval', Math.max(5, Number(body.interval) || 10));
              if (body.password) await writeFile(PASS_FILE, body.password, { mode: 0o600 });
              await pub.start();
              sendJson(res, 200, { status: 'ok' });
            } catch (err: any) {
              sendJson(res, 500, { error: err.message });
            }
          }
        },
        {
          method: 'GET', path: '/api/mqtt/status',
          handler: async (_req, res) => {
            sendJson(res, 200, {
              enabled: pub.cfg?.enabled ?? false,
              connected: pub.connected,
              lastPublish: pub.lastPublish || null,
              lastError: pub.lastError || null,
              broker: pub.cfg ? `${pub.cfg.broker}:${pub.cfg.port}` : null,
              entities: ENTITIES.map(e => ({
                id: e.id, name: e.name, component: e.component, unit: e.unit ?? '',
                value: pub.lastStates[e.id] ?? null,
              })),
            });
          }
        },
        {
          method: 'POST', path: '/api/mqtt/republish',
          handler: async (_req, res) => {
            await pub.start();
            sendJson(res, 200, { status: 'ok' });
          }
        },
      ],
    };
  }
};

export default plugin;
