/**
 * AiMesh plugin — ASUS AiMesh topology, clients, binding, node management.
 * Uses the asus-aimesh library for all router communication.
 */

import { readFile } from 'node:fs/promises';
import { AsusAiMeshClient } from '../lib/asus-aimesh/index.js';
import { sendJson, readJson } from '../core/router.js';
import type { Plugin, PluginContext, PluginRegistration } from '../types/plugin.js';

const PASS_FILE = '/etc/laubter_mesh_secret';

let asusClient: AsusAiMeshClient | null = null;

async function getClient(ctx: PluginContext): Promise<AsusAiMeshClient> {
  if (asusClient) return asusClient;

  const host = String(await ctx.uci.getValue('laubter', 'mesh', 'host') ?? '192.168.50.2');
  const port = parseInt(String(await ctx.uci.getValue('laubter', 'mesh', 'port') ?? '8443'));
  const proto = (await ctx.uci.getValue('laubter', 'mesh', 'proto') ?? 'https') as 'https' | 'http';
  const username = String(await ctx.uci.getValue('laubter', 'mesh', 'username') ?? 'admin');
  let password = '';
  try { password = await readFile(PASS_FILE, 'utf-8'); } catch {}

  asusClient = new AsusAiMeshClient({ host, port, proto, username, password });
  return asusClient;
}

const plugin: Plugin = {
  manifest: { name: 'aimesh', version: '2.0.0', description: 'ASUS AiMesh topology, clients, binding, management', dependencies: ['dhcp'] },

  async setup(ctx: PluginContext): Promise<PluginRegistration> {
    return {
      routes: [
        {
          method: 'GET', path: '/api/mesh/nodes',
          handler: async (_req, res) => {
            const client = await getClient(ctx);
            try { sendJson(res, 200, await client.getNodes()); }
            catch (e) { sendJson(res, 503, { error: String(e) }); }
          }
        },
        {
          method: 'GET', path: '/api/mesh/clients',
          handler: async (_req, res) => {
            const client = await getClient(ctx);
            try { sendJson(res, 200, await client.getClients()); }
            catch (e) { sendJson(res, 503, { error: String(e) }); }
          }
        },
        {
          method: 'GET', path: '/api/mesh/topology',
          handler: async (_req, res) => {
            const client = await getClient(ctx);
            try {
              const data = await client.getFullTopology();
              sendJson(res, 200, {
                nodes: { get_cfg_clientlist: data.nodes },
                clients: { get_clientlist: data.clients },
                topology: { get_allclientlist: data.topology },
                info: data.info
              });
            } catch (e) { sendJson(res, 503, { error: String(e) }); }
          }
        },
        {
          method: 'POST', path: '/api/mesh/bind',
          handler: async (req, res) => {
            const body = await readJson<{ client_mac: string; target_mac: string; band?: string }>(req);
            const client = await getClient(ctx);
            try {
              if (body.target_mac) {
                await client.bindClient(body.client_mac, body.target_mac, body.band);
              } else {
                await client.unbindClient(body.client_mac);
              }
              sendJson(res, 200, { status: 'ok' });
            } catch (e) { sendJson(res, 500, { error: String(e) }); }
          }
        },
        {
          method: 'POST', path: '/api/mesh/node/led',
          handler: async (req, res) => {
            const body = await readJson<{ mac: string; enabled: boolean }>(req);
            const client = await getClient(ctx);
            try { await client.setLed(body.mac, body.enabled); sendJson(res, 200, { status: 'ok' }); }
            catch (e) { sendJson(res, 500, { error: String(e) }); }
          }
        },
        {
          // Global mesh backhaul mode. The per-node "backhaul priority" the
          // old endpoint pretended to set was a fiction — there's no such
          // nvram key. The actual setting (amas_eap_bhmode) is master-wide.
          method: 'POST', path: '/api/mesh/backhaul',
          handler: async (req, res) => {
            const body = await readJson<{ mode: 'auto' | 'wan_only' | string }>(req);
            const client = await getClient(ctx);
            try { await client.setBackhaulMode(body.mode); sendJson(res, 200, { status: 'ok' }); }
            catch (e) { sendJson(res, 500, { error: String(e) }); }
          }
        },
        {
          method: 'POST', path: '/api/mesh/node/preferred-uplink',
          handler: async (req, res) => {
            const body = await readJson<{ mac: string; target_bssid: string }>(req);
            const client = await getClient(ctx);
            try { await client.setPreferredUplink(body.mac, body.target_bssid ?? ''); sendJson(res, 200, { status: 'ok' }); }
            catch (e) { sendJson(res, 500, { error: String(e) }); }
          }
        },
        {
          method: 'POST', path: '/api/mesh/node/reboot',
          handler: async (req, res) => {
            const body = await readJson<{ mac: string }>(req);
            const client = await getClient(ctx);
            try { await client.rebootNode(body.mac); sendJson(res, 200, { status: 'ok' }); }
            catch (e) { sendJson(res, 500, { error: String(e) }); }
          }
        },
        {
          method: 'POST', path: '/api/mesh/node/remove',
          handler: async (req, res) => {
            const body = await readJson<{ mac: string }>(req);
            const client = await getClient(ctx);
            try { await client.removeNode(body.mac); sendJson(res, 200, { status: 'ok' }); }
            catch (e) { sendJson(res, 500, { error: String(e) }); }
          }
        },
        {
          method: 'POST', path: '/api/mesh/reboot',
          handler: async (_req, res) => {
            const client = await getClient(ctx);
            try { await client.rebootMesh(); sendJson(res, 200, { status: 'ok' }); }
            catch (e) { sendJson(res, 500, { error: String(e) }); }
          }
        },
        {
          method: 'GET', path: '/api/mesh/config',
          handler: async (_req, res) => {
            const client = await getClient(ctx);
            sendJson(res, 200, { host: client.baseUrl, inCooldown: client.inCooldown });
          }
        },
        {
          method: 'POST', path: '/api/mesh/configure',
          handler: async (req, res) => {
            const body = await readJson<{ host: string; port: string; proto: string; username: string; password: string }>(req);
            try {
              // Ensure laubter.mesh section exists
              try { await ctx.uci.get('laubter', 'mesh'); } catch { await ctx.uci.addSection('laubter', 'mesh', 'mesh'); }
              if (body.host) await ctx.uci.set('laubter', 'mesh', 'host', body.host);
              if (body.port) await ctx.uci.set('laubter', 'mesh', 'port', body.port);
              if (body.proto) await ctx.uci.set('laubter', 'mesh', 'proto', body.proto);
              if (body.username) await ctx.uci.set('laubter', 'mesh', 'username', body.username);
              if (body.password) {
                const { writeFile } = await import('node:fs/promises');
                await writeFile('/etc/laubter_mesh_secret', body.password, { mode: 0o600 });
              }
              // Reset client to pick up new config
              asusClient = null;
              sendJson(res, 200, { status: 'ok' });
            } catch (e) {
              sendJson(res, 500, { error: String(e) });
            }
          }
        },
        {
          method: 'POST', path: '/api/mesh/test',
          handler: async (_req, res) => {
            const client = await getClient(ctx);
            const result = await client.testConnection();
            sendJson(res, result.ok ? 200 : 503, result);
          }
        },

        // Node stats (CPU, RAM, temperature, ports)
        {
          method: 'GET', path: '/api/mesh/node-stats',
          handler: async (_req, res) => {
            try {
              const client = await getClient(ctx);
              const stats = await client.getAllNodeStats();
              sendJson(res, 200, stats);
            } catch (err: any) {
              sendJson(res, 503, { error: err.message });
            }
          }
        },

        // WiFi configuration
        {
          method: 'GET', path: '/api/mesh/wifi',
          handler: async (_req, res) => {
            try { sendJson(res, 200, await (await getClient(ctx)).getWifiConfig()); }
            catch (err: any) { sendJson(res, 503, { error: err.message }); }
          }
        },
        {
          method: 'PUT', path: '/api/mesh/wifi/:band',
          handler: async (req, res, params) => {
            try {
              const body = await readJson<Record<string, unknown>>(req);
              await (await getClient(ctx)).setWifiConfig(parseInt(params.band), body as any);
              sendJson(res, 200, { status: 'ok' });
            } catch (err: any) { sendJson(res, 500, { error: err.message }); }
          }
        },

        // Guest networks
        {
          method: 'GET', path: '/api/mesh/guest',
          handler: async (_req, res) => {
            try { sendJson(res, 200, await (await getClient(ctx)).getGuestConfig()); }
            catch (err: any) { sendJson(res, 503, { error: err.message }); }
          }
        },
        {
          method: 'PUT', path: '/api/mesh/guest/:band/:id',
          handler: async (req, res, params) => {
            try {
              const body = await readJson<Record<string, unknown>>(req);
              await (await getClient(ctx)).setGuestConfig(parseInt(params.band), parseInt(params.id), body as any);
              sendJson(res, 200, { status: 'ok' });
            } catch (err: any) { sendJson(res, 500, { error: err.message }); }
          }
        },

        // Radio configuration
        {
          method: 'GET', path: '/api/mesh/radio',
          handler: async (_req, res) => {
            try { sendJson(res, 200, await (await getClient(ctx)).getRadioConfig()); }
            catch (err: any) { sendJson(res, 503, { error: err.message }); }
          }
        },
        {
          method: 'PUT', path: '/api/mesh/radio/:band',
          handler: async (req, res, params) => {
            try {
              const body = await readJson<Record<string, unknown>>(req);
              await (await getClient(ctx)).setRadioConfig(parseInt(params.band), body as any);
              sendJson(res, 200, { status: 'ok' });
            } catch (err: any) { sendJson(res, 500, { error: err.message }); }
          }
        },

        // Node onboarding
        {
          method: 'GET', path: '/api/mesh/onboarding',
          handler: async (_req, res) => {
            try { sendJson(res, 200, await (await getClient(ctx)).searchNodes()); }
            catch (err: any) { sendJson(res, 503, { error: err.message }); }
          }
        },
        {
          method: 'POST', path: '/api/mesh/onboarding',
          handler: async (req, res) => {
            try {
              const body = await readJson<{ mac: string }>(req);
              await (await getClient(ctx)).addNode(body.mac);
              sendJson(res, 200, { status: 'ok' });
            } catch (err: any) { sendJson(res, 500, { error: err.message }); }
          }
        },

        // Authoritative band list (so the UI doesn't render bands the master
        // doesn't physically have).
        {
          method: 'GET', path: '/api/mesh/bands',
          handler: async (_req, res) => {
            try { sendJson(res, 200, { bands: await (await getClient(ctx)).getBandIndices() }); }
            catch (err: any) { sendJson(res, 503, { error: err.message }); }
          }
        },

        // List all current sta_binding_list entries — see client.getBindings().
        // Stale bindings (target node MAC no longer in the mesh) are the most
        // common cause of clients failing to roam after a bind operation.
        {
          method: 'GET', path: '/api/mesh/bindings',
          handler: async (_req, res) => {
            try {
              const client = await getClient(ctx);
              const [bindings, nodes] = await Promise.all([
                client.getBindings(),
                client.getNodes().catch(() => []),
              ]);
              const knownMacs = new Set(nodes.map(n => n.mac.toUpperCase()));
              // Annotate each binding with whether its target node still exists.
              const annotated = bindings.map(b => ({
                ...b,
                nodeKnown: knownMacs.has(b.nodeMac),
                nodeAlias: nodes.find(n => n.mac.toUpperCase() === b.nodeMac)?.alias ?? '',
              }));
              sendJson(res, 200, { bindings: annotated });
            } catch (err: any) { sendJson(res, 503, { error: err.message }); }
          }
        },
        {
          method: 'POST', path: '/api/mesh/bindings/clear',
          handler: async (_req, res) => {
            try {
              await (await getClient(ctx)).clearAllBindings();
              sendJson(res, 200, { status: 'ok' });
            } catch (err: any) { sendJson(res, 500, { error: err.message }); }
          }
        },

        // ============================================================
        // ASUS Administration → System
        // ============================================================
        {
          method: 'GET', path: '/api/mesh/system',
          handler: async (_req, res) => {
            try { sendJson(res, 200, await (await getClient(ctx)).getSystemConfig()); }
            catch (err: any) { sendJson(res, 503, { error: err.message }); }
          }
        },
        {
          method: 'PUT', path: '/api/mesh/system',
          handler: async (req, res) => {
            try {
              const body = await readJson<Record<string, unknown>>(req);
              await (await getClient(ctx)).setSystemConfig(body as any);
              sendJson(res, 200, { status: 'ok' });
            } catch (err: any) { sendJson(res, 500, { error: err.message }); }
          }
        },

        // ============================================================
        // ASUS Administration → Firmware
        // ============================================================
        {
          method: 'GET', path: '/api/mesh/firmware',
          handler: async (_req, res) => {
            try { sendJson(res, 200, await (await getClient(ctx)).getFirmwareStatus()); }
            catch (err: any) { sendJson(res, 503, { error: err.message }); }
          }
        },
        {
          method: 'POST', path: '/api/mesh/firmware/check',
          handler: async (_req, res) => {
            try { await (await getClient(ctx)).checkFirmwareUpdate(); sendJson(res, 200, { status: 'ok' }); }
            catch (err: any) { sendJson(res, 500, { error: err.message }); }
          }
        },
        {
          method: 'PUT', path: '/api/mesh/firmware/policy',
          handler: async (req, res) => {
            try {
              const body = await readJson<{ autoCheckEnabled?: boolean; betaChannel?: boolean; checkTime?: string }>(req);
              await (await getClient(ctx)).setFirmwareUpdatePolicy(body);
              sendJson(res, 200, { status: 'ok' });
            } catch (err: any) { sendJson(res, 500, { error: err.message }); }
          }
        },

        // ============================================================
        // ASUS Wireless → Professional/Advanced (per band)
        // ============================================================
        {
          method: 'GET', path: '/api/mesh/wifi-advanced/:band',
          handler: async (_req, res, params) => {
            try { sendJson(res, 200, await (await getClient(ctx)).getWirelessAdvanced(parseInt(params.band))); }
            catch (err: any) { sendJson(res, 503, { error: err.message }); }
          }
        },
        {
          method: 'PUT', path: '/api/mesh/wifi-advanced/:band',
          handler: async (req, res, params) => {
            try {
              const body = await readJson<Record<string, unknown>>(req);
              await (await getClient(ctx)).setWirelessAdvanced(parseInt(params.band), body as any);
              sendJson(res, 200, { status: 'ok' });
            } catch (err: any) { sendJson(res, 500, { error: err.message }); }
          }
        },

        // ============================================================
        // ASUS Wireless → MAC Filter (per band)
        // ============================================================
        {
          method: 'GET', path: '/api/mesh/mac-filter/:band',
          handler: async (_req, res, params) => {
            try { sendJson(res, 200, await (await getClient(ctx)).getMacFilter(parseInt(params.band))); }
            catch (err: any) { sendJson(res, 503, { error: err.message }); }
          }
        },
        {
          method: 'PUT', path: '/api/mesh/mac-filter/:band',
          handler: async (req, res, params) => {
            try {
              const body = await readJson<{ mode: 'disabled' | 'allow' | 'deny'; list: string[] }>(req);
              await (await getClient(ctx)).setMacFilter(parseInt(params.band), body.mode, body.list ?? []);
              sendJson(res, 200, { status: 'ok' });
            } catch (err: any) { sendJson(res, 500, { error: err.message }); }
          }
        },

        // ============================================================
        // ASUS Smart Connect rule
        // ============================================================
        {
          method: 'GET', path: '/api/mesh/smart-connect',
          handler: async (_req, res) => {
            try { sendJson(res, 200, await (await getClient(ctx)).getSmartConnect()); }
            catch (err: any) { sendJson(res, 503, { error: err.message }); }
          }
        },
        {
          method: 'PUT', path: '/api/mesh/smart-connect',
          handler: async (req, res) => {
            try {
              const body = await readJson<Record<string, unknown>>(req);
              await (await getClient(ctx)).setSmartConnect(body as any);
              sendJson(res, 200, { status: 'ok' });
            } catch (err: any) { sendJson(res, 500, { error: err.message }); }
          }
        },

        // ============================================================
        // ASUS LAN → Switch Control (hwnat / jumbo / port speed)
        // ============================================================
        {
          method: 'GET', path: '/api/mesh/switch',
          handler: async (_req, res) => {
            try { sendJson(res, 200, await (await getClient(ctx)).getSwitchControl()); }
            catch (err: any) { sendJson(res, 503, { error: err.message }); }
          }
        },
        {
          method: 'PUT', path: '/api/mesh/switch',
          handler: async (req, res) => {
            try {
              const body = await readJson<Record<string, unknown>>(req);
              await (await getClient(ctx)).setSwitchControl(body as any);
              sendJson(res, 200, { status: 'ok' });
            } catch (err: any) { sendJson(res, 500, { error: err.message }); }
          }
        },

        // ============================================================
        // ASUS Settings Backup / Restore / Factory Reset
        // ============================================================
        {
          method: 'GET', path: '/api/mesh/settings-backup',
          handler: async (_req, res) => {
            try {
              const buf = await (await getClient(ctx)).downloadSettingsBackup();
              res.setHeader('Content-Type', 'application/octet-stream');
              res.setHeader('Content-Disposition', `attachment; filename="asus-settings-${Date.now()}.CFG"`);
              res.statusCode = 200;
              res.end(buf);
            } catch (err: any) { sendJson(res, 500, { error: err.message }); }
          }
        },
        {
          method: 'POST', path: '/api/mesh/factory-reset',
          handler: async (_req, res) => {
            try { await (await getClient(ctx)).factoryReset(); sendJson(res, 200, { status: 'ok' }); }
            catch (err: any) { sendJson(res, 500, { error: err.message }); }
          }
        },
      ],

      subscriptions: [
        {
          topic: 'mesh:topology',
          interval: 10000,
          collect: async () => {
            const client = await getClient(ctx);
            if (client.inCooldown) return null;
            try {
              const [nodesResp, clientsResp, topoResp] = await Promise.all([
                client.fetch<{ get_cfg_clientlist: unknown[] }>('get_cfg_clientlist()'),
                client.fetch<{ get_clientlist: unknown }>('get_clientlist()'),
                client.fetch<{ get_allclientlist: unknown }>('get_allclientlist()')
              ]);
              return { nodes: nodesResp, clients: clientsResp, topology: topoResp };
            } catch { return null; }
          }
        },
        {
          topic: 'mesh:node-stats',
          interval: 15000, // every 15s
          collect: async () => {
            const client = await getClient(ctx);
            if (client.inCooldown) return null;
            try {
              return await client.getAllNodeStats();
            } catch { return null; }
          }
        }
      ]
    };
  }
};

export default plugin;
