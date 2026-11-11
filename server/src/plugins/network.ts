/**
 * Network plugin — interfaces, devices, routes, connectivity.
 */

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { sendJson, readJson } from '../core/router.js';
import type { Plugin, PluginContext, PluginRegistration } from '../types/plugin.js';

const exec = promisify(execFile);

const plugin: Plugin = {
  manifest: { name: 'network', version: '1.0.0', description: 'Network interfaces, devices, routes' },

  async setup(ctx: PluginContext): Promise<PluginRegistration> {
    return {
      routes: [
        {
          method: 'GET', path: '/api/network/interfaces',
          handler: async (_req, res) => {
            const dump = await ctx.ubus.call<{ interface: unknown[] }>('network.interface', 'dump', {});
            sendJson(res, 200, dump.interface ?? []);
          }
        },
        {
          method: 'GET', path: '/api/network/devices',
          handler: async (_req, res) => {
            const status = await ctx.ubus.call<Record<string, unknown>>('network.device', 'status', {});
            sendJson(res, 200, status);
          }
        },
        {
          method: 'GET', path: '/api/network/wireless',
          handler: async (_req, res) => {
            const status = await ctx.ubus.call<Record<string, unknown>>('network.wireless', 'status', {});
            sendJson(res, 200, status);
          }
        },
        {
          method: 'POST', path: '/api/network/restart',
          handler: async (_req, res) => {
            await ctx.ubus.call('network', 'restart', {});
            sendJson(res, 200, { status: 'ok' });
          }
        },
        {
          method: 'POST', path: '/api/network/interface/:name/up',
          handler: async (_req, res, params) => {
            await ctx.ubus.call(`network.interface.${params.name}`, 'up', {});
            sendJson(res, 200, { status: 'ok' });
          }
        },
        {
          method: 'POST', path: '/api/network/interface/:name/down',
          handler: async (_req, res, params) => {
            await ctx.ubus.call(`network.interface.${params.name}`, 'down', {});
            sendJson(res, 200, { status: 'ok' });
          }
        },

        // UCI Network config CRUD
        {
          method: 'GET', path: '/api/network/config',
          handler: async (_req, res) => {
            try {
              ctx.uci.invalidate('network');
              const sections = await ctx.uci.sections('network', 'interface');
              sendJson(res, 200, { interfaces: sections });
            } catch (err: any) {
              sendJson(res, 500, { error: err.message });
            }
          }
        },
        {
          method: 'PUT', path: '/api/network/config/:name',
          handler: async (req, res, params) => {
            try {
              const body = await readJson<Record<string, string | string[]>>(req);
              for (const [key, val] of Object.entries(body)) {
                if (key.startsWith('.')) continue; // skip meta keys
                await ctx.uci.set('network', params.name, key, val);
              }
              sendJson(res, 200, { status: 'ok' });
            } catch (err: any) {
              sendJson(res, 500, { error: err.message });
            }
          }
        },
        {
          method: 'POST', path: '/api/network/config',
          handler: async (req, res) => {
            try {
              const body = await readJson<{ name?: string; type?: string; proto?: string }>(req);
              const name = await ctx.uci.addSection('network', 'interface', body.name);
              if (body.proto) await ctx.uci.set('network', name, 'proto', body.proto);
              sendJson(res, 200, { name });
            } catch (err: any) {
              sendJson(res, 500, { error: err.message });
            }
          }
        },
        {
          method: 'DELETE', path: '/api/network/config/:name',
          handler: async (_req, res, params) => {
            try {
              await ctx.uci.deleteSection('network', params.name);
              sendJson(res, 200, { status: 'ok' });
            } catch (err: any) {
              sendJson(res, 500, { error: err.message });
            }
          }
        },
        {
          method: 'POST', path: '/api/network/apply',
          handler: async (_req, res) => {
            try {
              // Commit is automatic (UCI client writes on set)
              // Restart networking
              ctx.uci.invalidate('network');
              await ctx.ubus.call('network', 'restart', {});
              sendJson(res, 200, { status: 'ok' });
            } catch (err: any) {
              sendJson(res, 500, { error: err.message });
            }
          }
        },
        {
          method: 'POST', path: '/api/network/revert',
          handler: async (_req, res) => {
            try {
              // Reload from disk, discarding in-memory changes
              ctx.uci.invalidate('network');
              // Re-read original file by reloading uci
              await exec('uci', ['revert', 'network']).catch(() => {});
              sendJson(res, 200, { status: 'ok' });
            } catch (err: any) {
              sendJson(res, 500, { error: err.message });
            }
          }
        }
      ],

      subscriptions: [
        {
          topic: 'network:status',
          interval: 5000,
          collect: async () => {
            const dump = await ctx.ubus.call<{ interface: unknown[] }>('network.interface', 'dump', {});
            return dump.interface ?? [];
          }
        }
      ]
    };
  }
};

export default plugin;
