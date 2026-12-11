/**
 * DNS plugin — AdGuard Home proxy for stats, filtering, query log, filter management.
 * Full feature parity with v1 laubter-adguard.
 */

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { sendJson, readJson } from '../core/router.js';
import type { Plugin, PluginContext, PluginRegistration } from '../types/plugin.js';

const exec = promisify(execFile);
const AG_BASE = 'http://127.0.0.1:3080';
const DNSMASQ_LOCAL_PORT = '5353';

async function adguardGet(path: string): Promise<unknown> {
  try {
    const { stdout } = await exec('curl', ['-sf', `${AG_BASE}${path}`], { timeout: 5000 });
    return JSON.parse(stdout);
  } catch { return null; }
}

/**
 * Some AGH endpoints are intrinsically slow:
 *  - /control/filtering/refresh   (re-downloads every subscribed blocklist)
 *  - /control/test_upstream_dns   (probes each upstream sequentially)
 *  - /control/dhcp/find_active_dhcp (sniffs the LAN)
 * For these we need a longer per-request timeout than the default 5s, otherwise
 * Node's child-process timeout kills the curl mid-download and we return 500.
 */
function timeoutFor(path: string): number {
  if (path.includes('/filtering/refresh')) return 60_000;
  if (path.includes('/test_upstream_dns')) return 30_000;
  if (path.includes('/dhcp/find_active_dhcp')) return 30_000;
  return 5_000;
}

async function adguardPost(path: string, body: unknown): Promise<unknown> {
  try {
    const { stdout } = await exec('curl', [
      '-sf', '-X', 'POST', '-H', 'Content-Type: application/json',
      '-d', JSON.stringify(body), `${AG_BASE}${path}`
    ], { timeout: timeoutFor(path) });
    return stdout ? JSON.parse(stdout) : { ok: true };
  } catch { return null; }
}

async function adguardPut(path: string, body: unknown): Promise<unknown> {
  try {
    const { stdout } = await exec('curl', [
      '-sf', '-X', 'PUT', '-H', 'Content-Type: application/json',
      '-d', JSON.stringify(body), `${AG_BASE}${path}`
    ], { timeout: timeoutFor(path) });
    return stdout ? JSON.parse(stdout) : { ok: true };
  } catch { return null; }
}

const plugin: Plugin = {
  manifest: { name: 'dns', version: '2.0.0', description: 'AdGuard Home DNS — stats, filters, query log, protection control' },

  async setup(_ctx: PluginContext): Promise<PluginRegistration> {
    return {
      routes: [
        { method: 'GET', path: '/api/dns/status', handler: async (_req, res) => sendJson(res, 200, await adguardGet('/control/status') ?? {}) },
        { method: 'GET', path: '/api/dns/stats', handler: async (_req, res) => sendJson(res, 200, await adguardGet('/control/stats') ?? {}) },
        {
          // AGH /control/querylog supports `search`, `response_status`, `older_than`, `limit`.
          // We forward the raw querystring so the frontend can filter server-side
          // (filtering 100 entries client-side worked, but real per-client breakdown
          // wants the full history filtered by AGH's own indexer).
          method: 'GET', path: '/api/dns/querylog',
          handler: async (req, res) => {
            const url = new URL(req.url ?? '/', 'http://x');
            const qs = url.searchParams.toString();
            const path = '/control/querylog' + (qs ? `?${qs}` : '?limit=100');
            sendJson(res, 200, await adguardGet(path) ?? { data: [] });
          }
        },
        { method: 'GET', path: '/api/dns/filtering', handler: async (_req, res) => sendJson(res, 200, await adguardGet('/control/filtering/status') ?? {}) },

        // Toggle protection
        {
          method: 'POST', path: '/api/dns/protection',
          handler: async (req, res) => {
            const body = await readJson<{ enabled: boolean }>(req);
            await adguardPost('/control/dns_config', { protection_enabled: body.enabled });
            sendJson(res, 200, { status: 'ok' });
          }
        },

        // Toggle filtering
        {
          method: 'POST', path: '/api/dns/filtering/toggle',
          handler: async (req, res) => {
            const body = await readJson<{ enabled: boolean }>(req);
            await adguardPost('/control/filtering/config', { enabled: body.enabled, interval: 24 });
            sendJson(res, 200, { status: 'ok' });
          }
        },

        // Add filter
        {
          method: 'POST', path: '/api/dns/filters',
          handler: async (req, res) => {
            const body = await readJson<{ name: string; url: string }>(req);
            const result = await adguardPost('/control/filtering/add_url', { name: body.name, url: body.url, whitelist: false });
            sendJson(res, result ? 200 : 500, result ?? { error: 'Failed' });
          }
        },

        // Remove filter
        {
          method: 'DELETE', path: '/api/dns/filters',
          handler: async (req, res) => {
            const body = await readJson<{ url: string }>(req);
            const result = await adguardPost('/control/filtering/remove_url', { url: body.url, whitelist: false });
            sendJson(res, result ? 200 : 500, result ?? { error: 'Failed' });
          }
        },

        // Toggle individual filter
        {
          method: 'POST', path: '/api/dns/filters/toggle',
          handler: async (req, res) => {
            const body = await readJson<{ url: string; enabled: boolean }>(req);
            const data = { url: body.url, data: { enabled: body.enabled }, whitelist: false };
            const result = await adguardPost('/control/filtering/set_url', data);
            sendJson(res, result ? 200 : 500, result ?? { error: 'Failed' });
          }
        },

        // ============================================================
        // Custom user rules (whitelist / bypass / specific blocks)
        //
        // AGH stores these as a single newline-separated string. Syntax mirrors
        // ABP / uBlock Origin: `||domain^` blocks, `@@||domain^` allows, etc.
        // Common use: `@@||target-domain.com^` to bypass AGH on sites that
        // detect adblockers and refuse to load.
        // ============================================================
        {
          method: 'GET', path: '/api/dns/user-rules',
          handler: async (_req, res) => {
            const status = await adguardGet('/control/filtering/status') as { user_rules?: string[] } | null;
            sendJson(res, 200, { rules: (status?.user_rules ?? []).join('\n') });
          }
        },
        {
          method: 'PUT', path: '/api/dns/user-rules',
          handler: async (req, res) => {
            const body = await readJson<{ rules: string }>(req);
            // AGH expects an array of rule strings, one per line.
            const rules = body.rules.split('\n').map(l => l.trim()).filter(l => l.length > 0);
            const result = await adguardPost('/control/filtering/set_rules', { rules });
            sendJson(res, result ? 200 : 500, result ?? { error: 'Failed' });
          }
        },

        // ============================================================
        // Pause / resume protection (timed)
        //
        // AGH supports temporarily disabling protection with a duration_ms.
        // Server auto-re-enables after the timeout. Pass `duration: 0` (or
        // omit) for an indefinite pause.
        // ============================================================
        {
          method: 'POST', path: '/api/dns/protection/pause',
          handler: async (req, res) => {
            const body = await readJson<{ minutes?: number }>(req);
            const duration = (body.minutes ?? 0) * 60_000;
            await adguardPost('/control/protection', { enabled: false, duration });
            sendJson(res, 200, { status: 'ok', duration_ms: duration });
          }
        },

        // ============================================================
        // DNS Rewrites — map domain → IP server-side
        // ============================================================
        {
          method: 'GET', path: '/api/dns/rewrites',
          handler: async (_req, res) => sendJson(res, 200, await adguardGet('/control/rewrite/list') ?? [])
        },
        {
          method: 'POST', path: '/api/dns/rewrites',
          handler: async (req, res) => {
            const body = await readJson<{ domain: string; answer: string }>(req);
            const result = await adguardPost('/control/rewrite/add', { domain: body.domain, answer: body.answer });
            sendJson(res, result ? 200 : 500, result ?? { error: 'Failed' });
          }
        },
        {
          method: 'DELETE', path: '/api/dns/rewrites',
          handler: async (req, res) => {
            const body = await readJson<{ domain: string; answer: string }>(req);
            const result = await adguardPost('/control/rewrite/delete', { domain: body.domain, answer: body.answer });
            sendJson(res, result ? 200 : 500, result ?? { error: 'Failed' });
          }
        },

        // ============================================================
        // Persistent clients — named clients with per-client filtering
        //
        // AGH separates these from the auto-discovered list (which only carries
        // stats). A persistent client lets you set per-client blocklist rules,
        // tags (e.g. user_kid), upstream DNS, and blocked services overrides.
        // ============================================================
        {
          method: 'GET', path: '/api/dns/clients',
          handler: async (_req, res) => {
            const data = await adguardGet('/control/clients') as Record<string, unknown> | null;
            sendJson(res, 200, data ?? { clients: [], auto_clients: [], supported_tags: [] });
          }
        },
        {
          method: 'POST', path: '/api/dns/clients',
          handler: async (req, res) => {
            const body = await readJson<Record<string, unknown>>(req);
            const result = await adguardPost('/control/clients/add', body);
            sendJson(res, result ? 200 : 500, result ?? { error: 'Failed' });
          }
        },
        {
          method: 'PUT', path: '/api/dns/clients',
          handler: async (req, res) => {
            const body = await readJson<{ name: string; data: Record<string, unknown> }>(req);
            const result = await adguardPost('/control/clients/update', body);
            sendJson(res, result ? 200 : 500, result ?? { error: 'Failed' });
          }
        },
        {
          method: 'DELETE', path: '/api/dns/clients',
          handler: async (req, res) => {
            const body = await readJson<{ name: string }>(req);
            const result = await adguardPost('/control/clients/delete', { name: body.name });
            sendJson(res, result ? 200 : 500, result ?? { error: 'Failed' });
          }
        },

        // ============================================================
        // Blocked services (one-click blocks for TikTok, Facebook, etc.)
        //
        // AGH ships a curated list of services with pre-built rule packs.
        // Frontend renders an icon grid; toggling adds/removes the service
        // ID from the global blocked-services array (or per-client array).
        // ============================================================
        {
          method: 'GET', path: '/api/dns/blocked-services/all',
          handler: async (_req, res) => sendJson(res, 200, await adguardGet('/control/blocked_services/all') ?? { blocked_services: [] })
        },
        {
          method: 'GET', path: '/api/dns/blocked-services',
          handler: async (_req, res) => sendJson(res, 200, await adguardGet('/control/blocked_services/get') ?? { ids: [], schedule: null })
        },
        {
          method: 'PUT', path: '/api/dns/blocked-services',
          handler: async (req, res) => {
            const body = await readJson<{ ids: string[]; schedule?: unknown }>(req);
            // AGH /update expects the full envelope with both ids + schedule.
            const current = await adguardGet('/control/blocked_services/get') as { schedule?: unknown } | null;
            const result = await adguardPut('/control/blocked_services/update', {
              ids: body.ids,
              schedule: body.schedule ?? current?.schedule ?? null,
            });
            sendJson(res, result ? 200 : 500, result ?? { error: 'Failed' });
          }
        },

        // ============================================================
        // Allowlist filter sources (separate from blocklists in AGH).
        // The base /api/dns/filters endpoints already handle blocklists;
        // these mirror them with `whitelist: true`.
        // ============================================================
        {
          method: 'POST', path: '/api/dns/allowlist',
          handler: async (req, res) => {
            const body = await readJson<{ name: string; url: string }>(req);
            const result = await adguardPost('/control/filtering/add_url', { name: body.name, url: body.url, whitelist: true });
            sendJson(res, result ? 200 : 500, result ?? { error: 'Failed' });
          }
        },
        {
          method: 'DELETE', path: '/api/dns/allowlist',
          handler: async (req, res) => {
            const body = await readJson<{ url: string }>(req);
            const result = await adguardPost('/control/filtering/remove_url', { url: body.url, whitelist: true });
            sendJson(res, result ? 200 : 500, result ?? { error: 'Failed' });
          }
        },
        {
          method: 'POST', path: '/api/dns/allowlist/toggle',
          handler: async (req, res) => {
            const body = await readJson<{ url: string; enabled: boolean }>(req);
            const result = await adguardPost('/control/filtering/set_url', { url: body.url, data: { enabled: body.enabled }, whitelist: true });
            sendJson(res, result ? 200 : 500, result ?? { error: 'Failed' });
          }
        },

        // Query log config
        {
          method: 'GET', path: '/api/dns/querylog/config',
          handler: async (_req, res) => sendJson(res, 200, await adguardGet('/control/querylog/config') ?? {})
        },
        {
          method: 'PUT', path: '/api/dns/querylog/config',
          handler: async (req, res) => {
            const body = await readJson<Record<string, unknown>>(req);
            await adguardPost('/control/querylog/config/update', body);
            sendJson(res, 200, { status: 'ok' });
          }
        },

        // ============================================================
        // DNS settings — upstreams / bootstrap / fallback / DNSSEC / blocking mode
        //
        // /control/dns_info returns the full server config; PUT'ing back any
        // subset patches just those fields. Supports DNS-over-HTTPS/TLS/QUIC
        // upstreams (`https://...`, `tls://...`, `quic://...`).
        // ============================================================
        {
          method: 'GET', path: '/api/dns/dns-config',
          handler: async (_req, res) => sendJson(res, 200, await adguardGet('/control/dns_info') ?? {})
        },
        {
          method: 'PUT', path: '/api/dns/dns-config',
          handler: async (req, res) => {
            const body = await readJson<Record<string, unknown>>(req);
            const result = await adguardPost('/control/dns_config', body);
            sendJson(res, result ? 200 : 500, result ?? { error: 'Failed' });
          }
        },
        {
          // Probe a list of upstreams; AGH returns {<upstream>: 'OK' | error msg}.
          method: 'POST', path: '/api/dns/dns-config/test',
          handler: async (req, res) => {
            const body = await readJson<{ upstream_dns: string[]; bootstrap_dns?: string[]; fallback_dns?: string[]; private_upstream?: string[] }>(req);
            const result = await adguardPost('/control/test_upstream_dns', body);
            sendJson(res, 200, result ?? {});
          }
        },

        // ============================================================
        // Safe Browsing / Parental Control / SafeSearch
        //
        // These are AGH's optional content filters layered on top of the
        // blocklists. SafeBrowsing checks domains against Google's API;
        // Parental adds an adult-content filter; SafeSearch enforces safe
        // mode on supported search engines (Google, Bing, etc.).
        // ============================================================
        {
          method: 'GET', path: '/api/dns/safebrowsing',
          handler: async (_req, res) => sendJson(res, 200, await adguardGet('/control/safebrowsing/status') ?? { enabled: false })
        },
        {
          method: 'POST', path: '/api/dns/safebrowsing',
          handler: async (req, res) => {
            const body = await readJson<{ enabled: boolean }>(req);
            await adguardPost(body.enabled ? '/control/safebrowsing/enable' : '/control/safebrowsing/disable', {});
            sendJson(res, 200, { status: 'ok' });
          }
        },
        {
          method: 'GET', path: '/api/dns/parental',
          handler: async (_req, res) => sendJson(res, 200, await adguardGet('/control/parental/status') ?? { enabled: false })
        },
        {
          method: 'POST', path: '/api/dns/parental',
          handler: async (req, res) => {
            const body = await readJson<{ enabled: boolean }>(req);
            await adguardPost(body.enabled ? '/control/parental/enable' : '/control/parental/disable', {});
            sendJson(res, 200, { status: 'ok' });
          }
        },
        {
          method: 'GET', path: '/api/dns/safesearch',
          handler: async (_req, res) => sendJson(res, 200, await adguardGet('/control/safesearch/status') ?? {})
        },
        {
          method: 'PUT', path: '/api/dns/safesearch',
          handler: async (req, res) => {
            const body = await readJson<Record<string, boolean>>(req);
            const result = await adguardPut('/control/safesearch/settings', body);
            sendJson(res, result ? 200 : 500, result ?? { error: 'Failed' });
          }
        },

        // ============================================================
        // Access list — global allow/disallow/block lists.
        //   allowed_clients      whitelist (only these can query AGH)
        //   disallowed_clients   blacklist (these can't query AGH)
        //   blocked_hosts        domains AGH refuses to resolve at all
        // ============================================================
        {
          method: 'GET', path: '/api/dns/access',
          handler: async (_req, res) => sendJson(res, 200, await adguardGet('/control/access/list') ?? { allowed_clients: [], disallowed_clients: [], blocked_hosts: [] })
        },
        {
          method: 'POST', path: '/api/dns/access',
          handler: async (req, res) => {
            const body = await readJson<{ allowed_clients?: string[]; disallowed_clients?: string[]; blocked_hosts?: string[] }>(req);
            const result = await adguardPost('/control/access/set', body);
            sendJson(res, result ? 200 : 500, result ?? { error: 'Failed' });
          }
        },

        // ============================================================
        // Filtering — allowlist subscribed sources + view (we already had
        // add/remove/toggle; this exposes the full status incl. whitelist).
        // ============================================================
        {
          method: 'GET', path: '/api/dns/allowlist',
          handler: async (_req, res) => {
            const status = await adguardGet('/control/filtering/status') as { whitelist_filters?: unknown[] } | null;
            sendJson(res, 200, { filters: status?.whitelist_filters ?? [] });
          }
        },

        // ============================================================
        // Maintenance ops — refresh / clear / test
        // ============================================================
        {
          // Force re-download of all subscribed filter URLs (blocklists + allowlists).
          method: 'POST', path: '/api/dns/filters/refresh',
          handler: async (req, res) => {
            type Body = { whitelist?: boolean };
            const body = await readJson<Body>(req).catch(() => ({} as Body));
            const result = await adguardPost('/control/filtering/refresh', { whitelist: !!body.whitelist });
            sendJson(res, result ? 200 : 500, result ?? { error: 'Failed' });
          }
        },
        {
          // Reset rolling stats counters (top domains, top clients, etc.).
          method: 'POST', path: '/api/dns/stats/reset',
          handler: async (_req, res) => {
            await adguardPost('/control/stats_reset', {});
            sendJson(res, 200, { status: 'ok' });
          }
        },
        {
          // Clear query log.
          method: 'POST', path: '/api/dns/querylog/clear',
          handler: async (_req, res) => {
            await adguardPost('/control/querylog_clear', {});
            sendJson(res, 200, { status: 'ok' });
          }
        },
        {
          // Clear AGH's in-process DNS cache (useful when blocklist changes
          // aren't taking effect because the answer is still cached).
          method: 'POST', path: '/api/dns/cache/clear',
          handler: async (_req, res) => {
            await adguardPost('/control/cache_clear', {});
            sendJson(res, 200, { status: 'ok' });
          }
        },
        {
          // "What would AGH do for this domain?" — returns matched filter,
          // rule text, and resolution decision. Best debugging tool AGH ships.
          method: 'GET', path: '/api/dns/check-host',
          handler: async (req, res) => {
            const url = new URL(req.url ?? '/', 'http://x');
            const name = url.searchParams.get('name') ?? '';
            const qtype = url.searchParams.get('qtype');
            const path = `/control/filtering/check_host?name=${encodeURIComponent(name)}${qtype ? `&qtype=${qtype}` : ''}`;
            sendJson(res, 200, await adguardGet(path) ?? {});
          }
        },

        // ============================================================
        // Stats config (retention period etc.)
        // ============================================================
        {
          method: 'GET', path: '/api/dns/stats/config',
          handler: async (_req, res) => sendJson(res, 200, await adguardGet('/control/stats/config') ?? {})
        },
        {
          method: 'PUT', path: '/api/dns/stats/config',
          handler: async (req, res) => {
            const body = await readJson<Record<string, unknown>>(req);
            const result = await adguardPut('/control/stats/config/update', body);
            sendJson(res, result ? 200 : 500, result ?? { error: 'Failed' });
          }
        },

        // Rewrite update in-place (target value of an existing rewrite).
        // AGH's rewrite/update body shape: { target: {domain, answer}, update: {domain, answer} }.
        {
          method: 'PUT', path: '/api/dns/rewrites',
          handler: async (req, res) => {
            const body = await readJson<{ target: { domain: string; answer: string }; update: { domain: string; answer: string } }>(req);
            const result = await adguardPut('/control/rewrite/update', body);
            sendJson(res, result ? 200 : 500, result ?? { error: 'Failed' });
          }
        },

        // Local DNS resolution — check status
        {
          method: 'GET', path: '/api/dns/local-dns',
          handler: async (_req, res) => {
            try {
              const { stdout: port } = await exec('uci', ['get', 'dhcp.@dnsmasq[0].port']);
              const { stdout: domainRaw } = await exec('uci', ['get', 'dhcp.@dnsmasq[0].domain']).catch(() => ({ stdout: 'lan' }));
              const domain = domainRaw.trim() || 'lan';
              const dnsInfo = await adguardGet('/control/dns_info') as any;
              const upstreams: string[] = dnsInfo?.upstream_dns ?? [];
              const hasLocalUpstream = upstreams.some((u: string) => u.includes(`[/${domain}/]`));
              const enabled = port.trim() === DNSMASQ_LOCAL_PORT && hasLocalUpstream;
              sendJson(res, 200, { enabled, domain, dnsmasqPort: port.trim() });
            } catch {
              sendJson(res, 200, { enabled: false, domain: 'lan', dnsmasqPort: '0' });
            }
          }
        },

        // Local DNS resolution — toggle
        {
          method: 'POST', path: '/api/dns/local-dns',
          handler: async (req, res) => {
            const body = await readJson<{ enabled: boolean }>(req);
            try {
              const { stdout: domainRaw } = await exec('uci', ['get', 'dhcp.@dnsmasq[0].domain']).catch(() => ({ stdout: 'lan' }));
              const domain = domainRaw.trim() || 'lan';
              // In a cluster only the active router runs dnsmasq, so forward to the gateway address:
              // either router's AdGuard then reaches it. Alone, the router forwards to itself.
              const { stdout: vipRaw } = await exec('uci', ['-q', 'get', 'laubter.cluster.vip']).catch(() => ({ stdout: '' }));
              const dnsmasqHost = vipRaw.trim() || '127.0.0.1';
              const localUpstream = `[/${domain}/]${dnsmasqHost}:${DNSMASQ_LOCAL_PORT}`;
              const restartDnsmasq = () => exec('sh', ['-c', 'pidof dnsmasq >/dev/null && /etc/init.d/dnsmasq restart || true']).catch(() => {}); // never start it on the standby

              // Get current AdGuard DNS config
              const dnsInfo = await adguardGet('/control/dns_info') as any;
              let upstreams: string[] = dnsInfo?.upstream_dns ?? [];
              let localPtrs: string[] = dnsInfo?.local_ptr_upstreams ?? [];

              if (body.enabled) {
                // 1. Set dnsmasq to listen on port 5353
                await exec('uci', ['set', `dhcp.@dnsmasq[0].port=${DNSMASQ_LOCAL_PORT}`]);
                await exec('uci', ['commit', 'dhcp']);
                await restartDnsmasq();

                // 2. Add local upstream to AdGuard via API
                upstreams = [localUpstream, ...upstreams.filter(u => !u.includes(`[/${domain}/]`))];
                localPtrs = [`${dnsmasqHost}:${DNSMASQ_LOCAL_PORT}`];

                await adguardPost('/control/dns_config', {
                  upstream_dns: upstreams,
                  local_ptr_upstreams: localPtrs,
                  use_private_ptr_resolvers: true,
                });
              } else {
                // 1. Disable dnsmasq DNS
                await exec('uci', ['set', 'dhcp.@dnsmasq[0].port=0']);
                await exec('uci', ['commit', 'dhcp']);
                await restartDnsmasq();

                // 2. Remove local upstream from AdGuard via API
                upstreams = upstreams.filter(u => !u.includes(`[/${domain}/]`));

                await adguardPost('/control/dns_config', {
                  upstream_dns: upstreams,
                  use_private_ptr_resolvers: false,
                });
              }

              sendJson(res, 200, { status: 'ok', enabled: body.enabled });
            } catch (err: any) {
              sendJson(res, 500, { error: err.message ?? String(err) });
            }
          }
        }
      ],

      subscriptions: [
        { topic: 'dns:stats', interval: 10000, collect: async () => await adguardGet('/control/stats') ?? {} }
      ]
    };
  }
};

export default plugin;
