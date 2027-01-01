<script lang="ts">
  /**
   * DNS settings — upstream/bootstrap/fallback servers, DNSSEC, blocking mode,
   * cache, EDNS Client Subnet, rate limits.
   *
   * AGH exposes the full server config as one envelope; we PUT subsets.
   * Notable knobs:
   *   - upstream_mode: how AGH picks an upstream when multiple are listed
   *       'load_balance' (default) | 'parallel' (race) | 'fastest_addr' (probe)
   *   - blocking_mode: how AGH responds to blocked queries
   *       'default' (filter list's choice) | 'refused' | 'nxdomain' | 'null_ip' | 'custom_ip'
   *   - DoH/DoT/DoQ upstreams use scheme prefixes: https://, tls://, quic://
   */
  import { onMount } from 'svelte';
  import { api } from '#lib/api/client.ts';
  import { Save, RefreshCw, AlertTriangle, Check, X } from '@lucide/svelte';

  interface DnsConfig {
    upstream_dns?: string[];
    bootstrap_dns?: string[];
    fallback_dns?: string[];
    upstream_mode?: 'load_balance' | 'parallel' | 'fastest_addr' | '';
    upstream_timeout?: number;
    dnssec_enabled?: boolean;
    disable_ipv6?: boolean;
    blocking_mode?: 'default' | 'refused' | 'nxdomain' | 'null_ip' | 'custom_ip' | '';
    blocking_ipv4?: string;
    blocking_ipv6?: string;
    blocked_response_ttl?: number;
    cache_size?: number;
    cache_ttl_min?: number;
    cache_ttl_max?: number;
    cache_optimistic?: boolean;
    edns_cs_enabled?: boolean;
    edns_cs_use_custom?: boolean;
    edns_cs_custom_ip?: string;
    ratelimit?: number;
    ratelimit_subnet_subnet_len_ipv4?: number;
    ratelimit_subnet_subnet_len_ipv6?: number;
    use_private_ptr_resolvers?: boolean;
    resolve_clients?: boolean;
    serve_http3?: boolean;
    use_http3_upstreams?: boolean;
  }

  // We store list-style fields as joined newlines for easy textarea editing,
  // splitting back on save. Separating in/out of the form-state simplifies
  // bind:value with multi-line inputs.
  let cfg = $state<DnsConfig | null>(null);
  let upstreamText = $state('');
  let bootstrapText = $state('');
  let fallbackText = $state('');
  let dirty = $state(false);
  let saving = $state(false);
  let testing = $state(false);
  let testResult = $state<Record<string, string> | null>(null);

  // Stats + query log retention. AGH stores intervals in milliseconds (stats)
  // and milliseconds (query log) but exposes them as separate endpoints with
  // similar shapes. We keep a local copy for editing.
  interface StatsConfig { interval?: number; enabled?: boolean; ignored?: string[]; }
  interface QueryLogConfig { enabled?: boolean; interval?: number; anonymize_client_ip?: boolean; ignored?: string[]; }
  let statsCfg = $state<StatsConfig | null>(null);
  let qlogCfg = $state<QueryLogConfig | null>(null);
  // User-facing day inputs (AGH stores ms; we render in days).
  const MS_PER_DAY = 86_400_000;
  let statsDays = $state(0);
  let qlogDays = $state(0);
  let statsEnabled = $state(true);
  let qlogEnabled = $state(true);
  let qlogAnon = $state(false);
  let retentionDirty = $state(false);
  let retentionSaving = $state(false);

  async function loadRetention() {
    const [sR, qR] = await Promise.all([
      api<StatsConfig>('/api/dns/stats/config').catch(() => ({} as StatsConfig)),
      api<QueryLogConfig>('/api/dns/querylog/config').catch(() => ({} as QueryLogConfig)),
    ]);
    statsCfg = sR; qlogCfg = qR;
    statsDays = Math.round((sR.interval ?? MS_PER_DAY) / MS_PER_DAY);
    qlogDays = Math.round((qR.interval ?? MS_PER_DAY) / MS_PER_DAY);
    statsEnabled = sR.enabled !== false;
    qlogEnabled = qR.enabled !== false;
    qlogAnon = qR.anonymize_client_ip ?? false;
    retentionDirty = false;
  }
  async function saveRetention() {
    retentionSaving = true;
    try {
      await Promise.all([
        api('/api/dns/stats/config', {
          method: 'PUT',
          body: JSON.stringify({ enabled: statsEnabled, interval: Math.max(1, statsDays) * MS_PER_DAY, ignored: statsCfg?.ignored ?? [] })
        }),
        api('/api/dns/querylog/config', {
          method: 'PUT',
          body: JSON.stringify({ enabled: qlogEnabled, interval: Math.max(1, qlogDays) * MS_PER_DAY, anonymize_client_ip: qlogAnon, ignored: qlogCfg?.ignored ?? [] })
        }),
      ]);
      retentionDirty = false;
    } catch (e) {
      alert(`Save failed: ${e instanceof Error ? e.message : e}`);
    } finally { retentionSaving = false; }
  }

  async function load() {
    cfg = await api<DnsConfig>('/api/dns/dns-config').catch(() => ({}));
    upstreamText = (cfg!.upstream_dns ?? []).join('\n');
    bootstrapText = (cfg!.bootstrap_dns ?? []).join('\n');
    fallbackText = (cfg!.fallback_dns ?? []).join('\n');
    dirty = false;
  }

  function lines(s: string): string[] {
    return s.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  }

  async function save() {
    if (!cfg) return;
    saving = true;
    try {
      const payload: DnsConfig = {
        ...cfg,
        upstream_dns: lines(upstreamText),
        bootstrap_dns: lines(bootstrapText),
        fallback_dns: lines(fallbackText),
      };
      await api('/api/dns/dns-config', { method: 'PUT', body: JSON.stringify(payload) });
      dirty = false;
      await load();
    } catch (e) {
      alert(`Save failed: ${e instanceof Error ? e.message : e}`);
    } finally {
      saving = false;
    }
  }

  async function testUpstreams() {
    testing = true;
    testResult = null;
    try {
      const r = await api<Record<string, string>>('/api/dns/dns-config/test', {
        method: 'POST',
        body: JSON.stringify({
          upstream_dns: lines(upstreamText),
          bootstrap_dns: lines(bootstrapText),
          fallback_dns: lines(fallbackText),
        }),
      });
      testResult = r;
    } catch (e) {
      alert(`Test failed: ${e instanceof Error ? e.message : e}`);
    } finally {
      testing = false;
    }
  }

  function markDirty() { dirty = true; }

  onMount(() => { load(); loadRetention(); });
</script>

<div class="space-y-4">
  <div class="flex items-center justify-between">
    <h2 class="text-base font-semibold">DNS Settings</h2>
    <div class="flex gap-2">
      <button onclick={testUpstreams} disabled={testing}
        class="px-3 py-1.5 rounded-lg bg-[var(--color-surface-700)] text-sm flex items-center gap-2 disabled:opacity-50">
        <RefreshCw size={13} class={testing ? 'animate-spin' : ''} /> {testing ? 'Testing…' : 'Test upstreams'}
      </button>
      <button onclick={save} disabled={!dirty || saving}
        class="px-3 py-1.5 rounded-lg bg-[var(--color-accent)] text-white text-sm flex items-center gap-2 disabled:opacity-50">
        <Save size={13} /> {saving ? 'Saving…' : 'Save'}
      </button>
    </div>
  </div>

  {#if !cfg}
    <div class="text-sm text-[var(--color-text-muted)]">Loading…</div>
  {:else}
    <!-- Upstream / bootstrap / fallback -->
    <div class="card p-5 space-y-4">
      <h3 class="text-sm font-semibold">Servers</h3>

      <label class="flex flex-col gap-1">
        <span class="text-xs text-[var(--color-text-muted)]">Upstream DNS — one per line. Supports DoH (https://), DoT (tls://), DoQ (quic://), or plain IP.</span>
        <textarea bind:value={upstreamText} oninput={markDirty} rows="5"
          class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)] font-mono text-xs"
          placeholder="https://dns.cloudflare.com/dns-query&#10;1.1.1.1"></textarea>
      </label>

      <label class="flex flex-col gap-1">
        <span class="text-xs text-[var(--color-text-muted)]">Bootstrap DNS — used to resolve the hostnames of DoH/DoT upstreams. Plain IPs only.</span>
        <textarea bind:value={bootstrapText} oninput={markDirty} rows="3"
          class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)] font-mono text-xs"
          placeholder="1.1.1.1&#10;9.9.9.10"></textarea>
      </label>

      <label class="flex flex-col gap-1">
        <span class="text-xs text-[var(--color-text-muted)]">Fallback DNS — used when all upstreams fail (e.g. censorship circumvent).</span>
        <textarea bind:value={fallbackText} oninput={markDirty} rows="2"
          class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)] font-mono text-xs"></textarea>
      </label>

      {#if testResult}
        <div class="card p-3 text-xs space-y-1">
          {#each Object.entries(testResult) as [server, status]}
            <div class="flex items-center gap-2 font-mono">
              {#if status === 'OK'}<Check size={12} class="text-[var(--color-success)]" />{:else}<X size={12} class="text-[var(--color-danger)]" />{/if}
              <span class="flex-1 truncate">{server}</span>
              <span class={status === 'OK' ? 'text-[var(--color-success)]' : 'text-[var(--color-danger)]'}>{status}</span>
            </div>
          {/each}
        </div>
      {/if}
    </div>

    <!-- Upstream mode + behavior -->
    <div class="card p-5 space-y-4">
      <h3 class="text-sm font-semibold">Resolution behavior</h3>
      <div class="grid grid-cols-2 gap-4 text-sm">
        <label class="flex flex-col gap-1">
          <span class="text-xs text-[var(--color-text-muted)]">Upstream mode</span>
          <select bind:value={cfg.upstream_mode} onchange={markDirty}
            class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)]">
            <option value="">Load balance (default)</option>
            <option value="parallel">Parallel (race all upstreams)</option>
            <option value="fastest_addr">Fastest IP (probe addresses)</option>
          </select>
        </label>
        <label class="flex flex-col gap-1">
          <span class="text-xs text-[var(--color-text-muted)]">Upstream timeout (sec)</span>
          <input type="number" bind:value={cfg.upstream_timeout} oninput={markDirty}
            class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)]" />
        </label>
        <label class="flex items-center gap-2">
          <input type="checkbox" bind:checked={cfg.dnssec_enabled} onchange={markDirty} />
          <span>Enable DNSSEC</span>
        </label>
        <label class="flex items-center gap-2">
          <input type="checkbox" bind:checked={cfg.disable_ipv6} onchange={markDirty} />
          <span>Disable IPv6 (drop AAAA)</span>
        </label>
        <label class="flex items-center gap-2">
          <input type="checkbox" bind:checked={cfg.resolve_clients} onchange={markDirty} />
          <span>Resolve client names</span>
        </label>
        <label class="flex items-center gap-2">
          <input type="checkbox" bind:checked={cfg.use_private_ptr_resolvers} onchange={markDirty} />
          <span>Use private PTR resolvers</span>
        </label>
        <label class="flex items-center gap-2">
          <input type="checkbox" bind:checked={cfg.serve_http3} onchange={markDirty} />
          <span>Serve DNS-over-HTTP/3</span>
        </label>
        <label class="flex items-center gap-2">
          <input type="checkbox" bind:checked={cfg.use_http3_upstreams} onchange={markDirty} />
          <span>Use HTTP/3 for upstream</span>
        </label>
      </div>
    </div>

    <!-- Blocking mode -->
    <div class="card p-5 space-y-4">
      <h3 class="text-sm font-semibold">Blocking mode</h3>
      <p class="text-xs text-[var(--color-text-muted)]">How AGH responds when a query is blocked.</p>
      <div class="grid grid-cols-2 gap-4 text-sm">
        <label class="flex flex-col gap-1 col-span-2">
          <span class="text-xs text-[var(--color-text-muted)]">Mode</span>
          <select bind:value={cfg.blocking_mode} onchange={markDirty}
            class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)]">
            <option value="">Default (rule's preferred response)</option>
            <option value="refused">REFUSED</option>
            <option value="nxdomain">NXDOMAIN</option>
            <option value="null_ip">Null IP (0.0.0.0 / ::)</option>
            <option value="custom_ip">Custom IP</option>
          </select>
        </label>
        {#if cfg.blocking_mode === 'custom_ip'}
          <label class="flex flex-col gap-1">
            <span class="text-xs text-[var(--color-text-muted)]">Blocked IPv4 response</span>
            <input type="text" bind:value={cfg.blocking_ipv4} oninput={markDirty}
              class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)] font-mono" />
          </label>
          <label class="flex flex-col gap-1">
            <span class="text-xs text-[var(--color-text-muted)]">Blocked IPv6 response</span>
            <input type="text" bind:value={cfg.blocking_ipv6} oninput={markDirty}
              class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)] font-mono" />
          </label>
        {/if}
        <label class="flex flex-col gap-1">
          <span class="text-xs text-[var(--color-text-muted)]">Blocked response TTL (sec)</span>
          <input type="number" bind:value={cfg.blocked_response_ttl} oninput={markDirty}
            class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)]" />
        </label>
      </div>
    </div>

    <!-- Cache -->
    <div class="card p-5 space-y-4">
      <h3 class="text-sm font-semibold">DNS cache</h3>
      <div class="grid grid-cols-2 gap-4 text-sm">
        <label class="flex flex-col gap-1">
          <span class="text-xs text-[var(--color-text-muted)]">Size (bytes)</span>
          <input type="number" bind:value={cfg.cache_size} oninput={markDirty}
            class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)]" />
        </label>
        <label class="flex flex-col gap-1">
          <span class="text-xs text-[var(--color-text-muted)]">Override min TTL (sec)</span>
          <input type="number" bind:value={cfg.cache_ttl_min} oninput={markDirty}
            class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)]" />
        </label>
        <label class="flex flex-col gap-1">
          <span class="text-xs text-[var(--color-text-muted)]">Override max TTL (sec)</span>
          <input type="number" bind:value={cfg.cache_ttl_max} oninput={markDirty}
            class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)]" />
        </label>
        <label class="flex items-center gap-2">
          <input type="checkbox" bind:checked={cfg.cache_optimistic} onchange={markDirty} />
          <span>Optimistic cache (serve stale while refreshing)</span>
        </label>
      </div>
    </div>

    <!-- Rate limit + EDNS -->
    <div class="card p-5 space-y-4">
      <h3 class="text-sm font-semibold">Rate limit & EDNS Client Subnet</h3>
      <div class="grid grid-cols-2 gap-4 text-sm">
        <label class="flex flex-col gap-1">
          <span class="text-xs text-[var(--color-text-muted)]">Rate limit (queries/sec per client; 0=off)</span>
          <input type="number" bind:value={cfg.ratelimit} oninput={markDirty}
            class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)]" />
        </label>
        <label class="flex items-center gap-2">
          <input type="checkbox" bind:checked={cfg.edns_cs_enabled} onchange={markDirty} />
          <span>Enable EDNS Client Subnet</span>
        </label>
        {#if cfg.edns_cs_enabled}
          <label class="flex items-center gap-2">
            <input type="checkbox" bind:checked={cfg.edns_cs_use_custom} onchange={markDirty} />
            <span>Use custom subnet</span>
          </label>
          {#if cfg.edns_cs_use_custom}
            <label class="flex flex-col gap-1">
              <span class="text-xs text-[var(--color-text-muted)]">Custom subnet IP</span>
              <input type="text" bind:value={cfg.edns_cs_custom_ip} oninput={markDirty}
                class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)] font-mono" />
            </label>
          {/if}
        {/if}
      </div>
    </div>

    {#if dirty}
      <div class="card p-3 text-xs flex items-center gap-2 text-amber-400">
        <AlertTriangle size={14} /> Unsaved changes — applying will restart the AdGuard DNS server briefly.
      </div>
    {/if}
  {/if}

  <!-- Stats + query log retention.
       Independent from the DNS server config above; saves via separate
       endpoints so changes here don't trigger a DNS restart. -->
  <div class="card p-5 space-y-4">
    <div class="flex items-center justify-between">
      <h3 class="text-sm font-semibold">Stats &amp; query log retention</h3>
      <button onclick={saveRetention} disabled={!retentionDirty || retentionSaving}
        class="px-3 py-1.5 rounded-lg bg-[var(--color-accent)] text-white text-sm flex items-center gap-2 disabled:opacity-50">
        <Save size={13} /> {retentionSaving ? 'Saving…' : (retentionDirty ? 'Save retention' : 'Saved')}
      </button>
    </div>
    <div class="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
      <div class="space-y-3">
        <h4 class="text-xs font-semibold text-[var(--color-text-secondary)] uppercase">Statistics</h4>
        <label class="flex items-center gap-2">
          <input type="checkbox" bind:checked={statsEnabled} onchange={() => retentionDirty = true} />
          <span>Enable statistics</span>
        </label>
        <label class="flex flex-col gap-1">
          <span class="text-xs text-[var(--color-text-muted)]">Retention period (days)</span>
          <input type="number" min="1" bind:value={statsDays} oninput={() => retentionDirty = true}
            class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)]" />
        </label>
      </div>
      <div class="space-y-3">
        <h4 class="text-xs font-semibold text-[var(--color-text-secondary)] uppercase">Query log</h4>
        <label class="flex items-center gap-2">
          <input type="checkbox" bind:checked={qlogEnabled} onchange={() => retentionDirty = true} />
          <span>Enable query log</span>
        </label>
        <label class="flex items-center gap-2">
          <input type="checkbox" bind:checked={qlogAnon} onchange={() => retentionDirty = true} />
          <span>Anonymize client IP</span>
        </label>
        <label class="flex flex-col gap-1">
          <span class="text-xs text-[var(--color-text-muted)]">Retention period (days)</span>
          <input type="number" min="1" bind:value={qlogDays} oninput={() => retentionDirty = true}
            class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)]" />
        </label>
      </div>
    </div>
  </div>
</div>
