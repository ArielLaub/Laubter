/**
 * VPN plugin — WireGuard server management, peer CRUD, QR codes, config export, public address / optional DDNS.
 * Full feature parity with v1 laubter-vpn + laubter-ddns rpcd plugins.
 */

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, writeFile, mkdir, unlink } from 'node:fs/promises';
import { isActive } from '../core/cluster.js';
import { sendJson, readJson } from '../core/router.js';
import type { Plugin, PluginContext, PluginRegistration } from '../types/plugin.js';

const exec = promisify(execFile);
const WG_DIR = '/etc/wireguard';
const DDNS_TOKEN_FILE = '/etc/laubter_ddns_token';

// --- Key generation ---
async function genKey(): Promise<{ privateKey: string; publicKey: string }> {
  const { stdout: priv } = await exec('wg', ['genkey']);
  const privateKey = String(priv).trim();
  const { stdout: pub } = await exec('sh', ['-c', `echo "${privateKey}" | wg pubkey`]);
  return { privateKey, publicKey: String(pub).trim() };
}

async function genPsk(): Promise<string> {
  const { stdout } = await exec('wg', ['genpsk']);
  return String(stdout).trim();
}

async function derivePublicKey(privateKey: string): Promise<string> {
  const { stdout } = await exec('sh', ['-c', `echo "${privateKey}" | wg pubkey`]);
  return String(stdout).trim();
}

/** Re-read peers. Not ifup: it runs `network reload`, which can drop the whole LAN. */
async function restartWg(): Promise<void> {
  if (!isActive()) return; // wg0 stays down on the standby
  await exec('sh', ['-c', 'ubus call network.interface.wg0 down; sleep 1; ubus call network.interface.wg0 up']).catch(() => {});
}

// --- WireGuard status ---
async function getWgStatus(): Promise<{ running: boolean; listenPort: string; peers: any[] }> {
  try {
    const { stdout } = await exec('wg', ['show', 'wg0', 'dump'], { timeout: 5000 });
    const lines = stdout.trim().split('\n');
    if (lines.length === 0) return { running: false, listenPort: '', peers: [] };

    const [, , listenPort] = lines[0].split('\t');
    const peers = lines.slice(1).map(line => {
      const [publicKey, psk, endpoint, allowedIps, latestHandshake, rxBytes, txBytes] = line.split('\t');
      return { publicKey, endpoint: endpoint === '(none)' ? '' : endpoint, allowedIps, latestHandshake: parseInt(latestHandshake) || 0, rxBytes: parseInt(rxBytes) || 0, txBytes: parseInt(txBytes) || 0 };
    });
    return { running: true, listenPort, peers };
  } catch {
    return { running: false, listenPort: '', peers: [] };
  }
}

// --- Client config ---
class PeerKeyMissing extends Error {}

/** Peers added by v1 are anonymous sections (cfgXXXXXX) whose key files are named after the description. */
async function readPeerKeys(section: string, description: string): Promise<{ privKey: string; psk: string }> {
  const names = [section, description.replace(/[^a-zA-Z0-9_]/g, '_')].filter(n => /^[A-Za-z0-9_]+$/.test(n));
  for (const n of names) {
    try {
      const privKey = await readFile(`${WG_DIR}/peer_${n}.key`, 'utf-8');
      const psk = await readFile(`${WG_DIR}/peer_${n}.psk`, 'utf-8');
      return { privKey: privKey.trim(), psk: psk.trim() };
    } catch {}
  }
  throw new PeerKeyMissing(`No private key for "${description || section}" on this router. Delete the client and add it again.`);
}

async function buildPeerConfig(ctx: PluginContext, section: string): Promise<string> {
  const peer = await ctx.uci.get('network', section);
  if (!peer) throw new PeerKeyMissing(`No VPN client "${section}"`);
  const { privKey, psk } = await readPeerKeys(section, String(peer.description ?? ''));

  const ifaces = await ctx.uci.sections('network', 'interface');
  const wg0 = ifaces.find(i => i.proto === 'wireguard');
  const serverPub = wg0?.private_key ? await derivePublicKey(wg0.private_key as string) : '';
  const listenPort = wg0?.listen_port ?? '51820';
  const clientIp = ((Array.isArray(peer.allowed_ips) ? peer.allowed_ips[0] : peer.allowed_ips) as string)?.replace('/32', '');

  const endpoint = await vpnEndpoint(ctx);

  return `[Interface]
PrivateKey = ${privKey}
Address = ${clientIp}/24
DNS = 192.168.50.1

[Peer]
PublicKey = ${serverPub}
PresharedKey = ${psk}
Endpoint = ${endpoint}:${listenPort}
AllowedIPs = 0.0.0.0/0, ::/0
PersistentKeepalive = 25
`;
}

// --- Public address ---
const ENDPOINT_RE = /^[A-Za-z0-9.:-]{1,253}$/;

async function configuredEndpoint(ctx: PluginContext): Promise<string> {
  return String(await ctx.uci.getValue('laubter', 'vpn', 'endpoint').catch(() => undefined) ?? '').trim();
}

/** What client configs connect to: the set address (static IP), else the DDNS name, else this router's WAN address */
async function vpnEndpoint(ctx: PluginContext): Promise<string> {
  const set = await configuredEndpoint(ctx);
  if (set) return set;
  const ddns = await getDdnsConfig(ctx);
  if (ddns.enabled === '1' && ddns.domain) return `${ddns.domain}.duckdns.org`;
  try {
    const wan = await ctx.ubus.call<Record<string, unknown>>('network.interface.wan', 'status', {});
    return (wan['ipv4-address'] as { address: string }[])?.[0]?.address ?? '';
  } catch { return ''; }
}

// --- DDNS helpers (optional: only needed without a static IP) ---
async function getDdnsConfig(ctx: PluginContext): Promise<Record<string, string>> {
  try {
    const section = await ctx.uci.get('laubter', 'ddns');
    if (!section) return {};
    let hasToken = false;
    try { await readFile(DDNS_TOKEN_FILE, 'utf-8'); hasToken = true; } catch {}
    return {
      enabled: (section.enabled as string) ?? '0',
      provider: (section.provider as string) ?? 'duckdns',
      domain: (section.domain as string) ?? '',
      interval: (section.interval as string) ?? '300',
      hasToken: hasToken ? '1' : '0'
    };
  } catch {
    return { enabled: '0', provider: 'duckdns', domain: '', interval: '300', hasToken: '0' };
  }
}

// --- DDNS updater (replaces v1's laubter-ddns procd loop) ---
interface DdnsResult { ok: boolean; ip: string; message: string; at: number }
let lastDdns: DdnsResult | null = null;

async function ddnsUpdate(ctx: PluginContext): Promise<DdnsResult> {
  const config = await getDdnsConfig(ctx);
  const token = (await readFile(DDNS_TOKEN_FILE, 'utf-8').catch(() => '')).trim();
  if (!config.domain || !token) return { ok: false, ip: '', message: 'DDNS not configured', at: Date.now() };
  try {
    const { stdout } = await exec('curl', ['-sf', '--max-time', '10',
      `https://www.duckdns.org/update?domains=${encodeURIComponent(config.domain)}&token=${encodeURIComponent(token)}&verbose=true`], { timeout: 15000 });
    const lines = stdout.trim().split('\n');
    const ok = lines[0] === 'OK';
    return { ok, ip: lines[1] ?? '', message: ok ? `Updated ${config.domain}.duckdns.org` : `DuckDNS returned: ${lines[0]}`, at: Date.now() };
  } catch (e) {
    return { ok: false, ip: '', message: `Request failed: ${String(e).slice(0, 200)}`, at: Date.now() };
  }
}

/** Runs every minute; performs an update once the configured interval has elapsed. */
async function ddnsTick(ctx: PluginContext): Promise<void> {
  if (!isActive()) return; // only the VIP holder updates DuckDNS
  const config = await getDdnsConfig(ctx);
  if (config.enabled !== '1') return;
  const intervalMs = Math.max(60, parseInt(config.interval) || 300) * 1000;
  if (lastDdns && Date.now() - lastDdns.at < intervalMs) return;
  const prevIp = lastDdns?.ip;
  lastDdns = await ddnsUpdate(ctx);
  if (!lastDdns.ok) ctx.log(`DDNS: ${lastDdns.message}`);
  else if (lastDdns.ip !== prevIp) ctx.log(`DDNS: ${lastDdns.message} → ${lastDdns.ip}`);
}

const plugin: Plugin = {
  manifest: { name: 'vpn', version: '2.0.0', description: 'WireGuard VPN with peer management, QR codes, DDNS' },

  async setup(ctx: PluginContext): Promise<PluginRegistration> {
    await mkdir(WG_DIR, { recursive: true }).catch(() => {});

    return {
      routes: [
        // --- Server status ---
        {
          method: 'GET', path: '/api/vpn/status',
          handler: async (_req, res) => {
            const wg = await getWgStatus();
            const ifaces = await ctx.uci.sections('network', 'interface');
            const wg0 = ifaces.find(i => i.proto === 'wireguard');
            const addresses = wg0 ? (Array.isArray(wg0.addresses) ? wg0.addresses : [wg0.addresses]).filter(Boolean) : [];

            // Merge UCI peer names with WG status
            const uciPeers = (await ctx.uci.sections('network')).filter(s => (s['.type'] as string).startsWith('wireguard_'));
            const peers = uciPeers.map(p => {
              const live = wg.peers.find(wp => wp.publicKey === p.public_key);
              return {
                section: p['.name'],
                description: p.description ?? '',
                publicKey: p.public_key ?? '',
                allowedIps: Array.isArray(p.allowed_ips) ? p.allowed_ips.join(', ') : p.allowed_ips ?? '',
                endpoint: live?.endpoint ?? '',
                latestHandshake: live?.latestHandshake ?? 0,
                rxBytes: live?.rxBytes ?? 0,
                txBytes: live?.txBytes ?? 0,
                online: live ? (Date.now() / 1000 - live.latestHandshake < 180) : false
              };
            });

            let serverPubKey = '';
            try {
              const privKey = wg0?.private_key as string;
              if (privKey) serverPubKey = await derivePublicKey(privKey);
            } catch {}

            sendJson(res, 200, {
              running: wg.running,
              listenPort: wg.listenPort || wg0?.listen_port || '',
              addresses,
              publicKey: serverPubKey,
              peers
            });
          }
        },

        // --- Peer CRUD ---
        {
          method: 'POST', path: '/api/vpn/peers',
          handler: async (req, res) => {
            const body = await readJson<{ name: string; allowed_ip?: string }>(req);
            if (!body.name) { sendJson(res, 400, { error: 'name required' }); return; }

            ctx.uci.invalidate('network'); // never write back a stale copy
            // Find next available IP
            const uciPeers = (await ctx.uci.sections('network')).filter(s => (s['.type'] as string).startsWith('wireguard_'));
            const usedIps = new Set(uciPeers.map(p => {
              const ips = Array.isArray(p.allowed_ips) ? p.allowed_ips[0] : p.allowed_ips;
              return (ips as string)?.replace('/32', '');
            }));
            let clientIp = body.allowed_ip;
            if (!clientIp) {
              for (let i = 2; i < 255; i++) {
                const ip = `10.0.0.${i}`;
                if (!usedIps.has(ip)) { clientIp = ip; break; }
              }
            }
            if (!clientIp) { sendJson(res, 500, { error: 'No available IPs' }); return; }
            if (!/^10\.0\.0\.\d{1,3}$/.test(clientIp)) { sendJson(res, 400, { error: 'Invalid address' }); return; }

            const keys = await genKey();
            const psk = await genPsk();

            // Save keys to files
            // UCI names allow only [A-Za-z0-9_]; anything else makes the whole file unreadable.
            // The prefix keeps a client called "lan" from colliding with an interface.
            const section = `peer_${body.name.replace(/[^a-zA-Z0-9_]/g, '_')}`;
            const description = body.name.replace(/[\x00-\x1f'"\\]/g, '').trim();
            if (await ctx.uci.get('network', section)) { sendJson(res, 409, { error: 'A client with this name already exists' }); return; }
            await writeFile(`${WG_DIR}/peer_${section}.key`, keys.privateKey, { mode: 0o600 });
            await writeFile(`${WG_DIR}/peer_${section}.psk`, psk, { mode: 0o600 });

            // Add UCI section
            const sid = await ctx.uci.addSection('network', 'wireguard_wg0', section);
            await ctx.uci.set('network', sid, 'description', description);
            await ctx.uci.set('network', sid, 'public_key', keys.publicKey);
            await ctx.uci.set('network', sid, 'preshared_key', psk);
            await ctx.uci.set('network', sid, 'allowed_ips', [`${clientIp}/32`]);
            await ctx.uci.set('network', sid, 'persistent_keepalive', '25');

            // Reload WireGuard
            await restartWg();

            sendJson(res, 201, {
              status: 'ok', name: body.name, section, publicKey: keys.publicKey,
              privateKey: keys.privateKey, psk, allowedIp: `${clientIp}/32`, clientIp
            });
          }
        },
        {
          method: 'DELETE', path: '/api/vpn/peers/:section',
          handler: async (_req, res, params) => {
            ctx.uci.invalidate('network');
            await ctx.uci.deleteSection('network', params.section);
            await unlink(`${WG_DIR}/peer_${params.section}.key`).catch(() => {});
            await unlink(`${WG_DIR}/peer_${params.section}.psk`).catch(() => {});
            await restartWg();
            sendJson(res, 200, { status: 'ok' });
          }
        },

        // --- Config & QR ---
        {
          method: 'GET', path: '/api/vpn/peers/:section/config',
          handler: async (_req, res, params) => {
            try {
              sendJson(res, 200, { config: await buildPeerConfig(ctx, params.section) });
            } catch (e) {
              sendJson(res, e instanceof PeerKeyMissing ? 404 : 500, { error: e instanceof PeerKeyMissing ? e.message : `Config generation failed: ${e}` });
            }
          }
        },
        {
          method: 'GET', path: '/api/vpn/peers/:section/qr',
          handler: async (_req, res, params) => {
            try {
              const config = await buildPeerConfig(ctx, params.section);
              const qr = exec('qrencode', ['-t', 'SVG', '-o', '-'], { timeout: 8000 });
              qr.child.stdin?.end(config); // execFile has no `input` option
              const { stdout } = await qr;
              sendJson(res, 200, { qr_svg_base64: Buffer.from(stdout).toString('base64') });
            } catch (e: any) {
              if (e instanceof PeerKeyMissing) { sendJson(res, 404, { error: e.message }); return; }
              const msg = e?.code === 'ENOENT' ? 'qrencode is not installed on this router (apk add qrencode)' : `QR generation failed: ${e}`;
              sendJson(res, 500, { error: msg });
            }
          }
        },

        // --- Server public key ---
        {
          method: 'GET', path: '/api/vpn/publickey',
          handler: async (_req, res) => {
            try {
              const ifaces = await ctx.uci.sections('network', 'interface');
              const wg0 = ifaces.find(i => i.proto === 'wireguard');
              const pub = wg0?.private_key ? await derivePublicKey(wg0.private_key as string) : '';
              sendJson(res, 200, { publicKey: pub });
            } catch {
              sendJson(res, 200, { publicKey: '' });
            }
          }
        },

        // --- DDNS ---
        {
          method: 'GET', path: '/api/vpn/ddns',
          handler: async (_req, res) => {
            const config = await getDdnsConfig(ctx);
            // Get public IP
            let publicIp = '';
            try { const { stdout } = await exec('curl', ['-sf', '--max-time', '5', 'https://api.ipify.org']); publicIp = stdout.trim(); } catch {}
            sendJson(res, 200, { ...config, publicIp, endpoint: await configuredEndpoint(ctx), lastUpdate: lastDdns });
          }
        },
        {
          method: 'PUT', path: '/api/vpn/endpoint',
          handler: async (req, res) => {
            const body = await readJson<{ endpoint?: string }>(req);
            const endpoint = String(body.endpoint ?? '').trim();
            if (endpoint && !ENDPOINT_RE.test(endpoint)) { sendJson(res, 400, { error: 'Enter an IP address or a host name' }); return; }
            try {
              if (!(await ctx.uci.get('laubter', 'vpn'))) await ctx.uci.addSection('laubter', 'vpn', 'vpn');
              await ctx.uci.set('laubter', 'vpn', 'endpoint', endpoint);
              sendJson(res, 200, { status: 'ok' });
            } catch (e) {
              sendJson(res, 500, { error: String(e) });
            }
          }
        },
        {
          method: 'PUT', path: '/api/vpn/ddns',
          handler: async (req, res) => {
            const body = await readJson<{ enabled: string; provider: string; domain: string; token?: string; interval: string }>(req);
            try {
              // Ensure laubter.ddns section exists
              if (!(await ctx.uci.get('laubter', 'ddns'))) await ctx.uci.addSection('laubter', 'ddns', 'ddns');
              await ctx.uci.set('laubter', 'ddns', 'enabled', body.enabled);
              await ctx.uci.set('laubter', 'ddns', 'provider', body.provider || 'duckdns');
              await ctx.uci.set('laubter', 'ddns', 'domain', body.domain);
              await ctx.uci.set('laubter', 'ddns', 'interval', body.interval || '300');
              if (body.token) await writeFile(DDNS_TOKEN_FILE, body.token, { mode: 0o600 });
              lastDdns = null; // apply new settings on the next tick
              sendJson(res, 200, { status: 'ok' });
            } catch (e) {
              sendJson(res, 500, { error: String(e) });
            }
          }
        },
        {
          method: 'POST', path: '/api/vpn/ddns/test',
          handler: async (_req, res) => {
            const config = await getDdnsConfig(ctx);
            const result = await ddnsUpdate(ctx);
            if (result.message === 'DDNS not configured') { sendJson(res, 400, { error: result.message }); return; }
            lastDdns = result;
            sendJson(res, 200, { status: result.ok ? 'ok' : 'error', ip: result.ip, message: result.message, domain: `${config.domain}.duckdns.org` });
          }
        }
      ],

      collectors: [
        { name: 'ddns', interval: 60_000, run: () => ddnsTick(ctx) }
      ]
    };
  }
};

export default plugin;
