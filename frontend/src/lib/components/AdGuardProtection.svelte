<script lang="ts">
  /**
   * Layered protection toggles — content filters that sit on top of the
   * subscribed blocklists.
   *
   *   Safe Browsing  — Google Safe Browsing API check (malware/phishing).
   *   Parental       — Adult-content filter (uses AGH's parental DB).
   *   SafeSearch     — Forces safe-search mode on supported engines by
   *                    rewriting their DNS to safe-mode endpoints.
   *
   * SafeSearch in AGH v0.107+ has per-engine toggles (Google, Bing, etc.).
   * Older firmwares only had a single boolean — we degrade gracefully if
   * the per-engine fields are absent.
   */
  import { onMount } from 'svelte';
  import { api } from '#lib/api/client.ts';
  import { Shield, Baby, Search } from '@lucide/svelte';

  let sb = $state(false);
  let pc = $state(false);
  let ss = $state<Record<string, boolean>>({ enabled: false });

  async function load() {
    const [sbR, pcR, ssR] = await Promise.all([
      api<{ enabled: boolean }>('/api/dns/safebrowsing').catch(() => ({ enabled: false })),
      api<{ enabled: boolean }>('/api/dns/parental').catch(() => ({ enabled: false })),
      api<Record<string, boolean>>('/api/dns/safesearch').catch(() => ({ enabled: false })),
    ]);
    sb = sbR.enabled;
    pc = pcR.enabled;
    ss = ssR;
  }

  async function toggleSb() {
    sb = !sb;
    await api('/api/dns/safebrowsing', { method: 'POST', body: JSON.stringify({ enabled: sb }) });
  }
  async function togglePc() {
    pc = !pc;
    await api('/api/dns/parental', { method: 'POST', body: JSON.stringify({ enabled: pc }) });
  }
  async function saveSafeSearch() {
    await api('/api/dns/safesearch', { method: 'PUT', body: JSON.stringify(ss) });
  }

  // Engines we know about; the toggles are no-op if AGH version doesn't support them.
  const ENGINES = ['google', 'bing', 'duckduckgo', 'youtube', 'pixabay', 'yandex', 'ecosia'];

  onMount(load);
</script>

<div class="space-y-4">
  <h2 class="text-base font-semibold">Protection</h2>

  <!-- Safe Browsing -->
  <div class="card p-5 flex items-start gap-4">
    <Shield size={20} class="text-[var(--color-accent-light)] mt-0.5" />
    <div class="flex-1">
      <div class="flex items-center justify-between mb-1">
        <h3 class="text-sm font-semibold">Safe Browsing</h3>
        <button class="w-10 h-5 rounded-full transition-colors relative {sb ? 'bg-[rgba(34,197,94,0.3)]' : 'bg-[var(--color-surface-600)]'}"
          onclick={toggleSb}>
          <span class="absolute top-0.5 w-4 h-4 rounded-full transition-all {sb ? 'left-5 bg-[var(--color-success)]' : 'left-0.5 bg-[var(--color-text-muted)]'}"></span>
        </button>
      </div>
      <p class="text-xs text-[var(--color-text-muted)]">Block domains flagged by AdGuard's Safe Browsing database (malware, phishing).</p>
    </div>
  </div>

  <!-- Parental -->
  <div class="card p-5 flex items-start gap-4">
    <Baby size={20} class="text-[var(--color-accent-light)] mt-0.5" />
    <div class="flex-1">
      <div class="flex items-center justify-between mb-1">
        <h3 class="text-sm font-semibold">Parental Control</h3>
        <button class="w-10 h-5 rounded-full transition-colors relative {pc ? 'bg-[rgba(34,197,94,0.3)]' : 'bg-[var(--color-surface-600)]'}"
          onclick={togglePc}>
          <span class="absolute top-0.5 w-4 h-4 rounded-full transition-all {pc ? 'left-5 bg-[var(--color-success)]' : 'left-0.5 bg-[var(--color-text-muted)]'}"></span>
        </button>
      </div>
      <p class="text-xs text-[var(--color-text-muted)]">Block adult-content domains using AdGuard's parental database.</p>
    </div>
  </div>

  <!-- SafeSearch -->
  <div class="card p-5 space-y-3">
    <div class="flex items-start gap-4">
      <Search size={20} class="text-[var(--color-accent-light)] mt-0.5" />
      <div class="flex-1">
        <div class="flex items-center justify-between mb-1">
          <h3 class="text-sm font-semibold">SafeSearch</h3>
          <button class="w-10 h-5 rounded-full transition-colors relative {ss.enabled ? 'bg-[rgba(34,197,94,0.3)]' : 'bg-[var(--color-surface-600)]'}"
            onclick={() => { ss.enabled = !ss.enabled; saveSafeSearch(); }}>
            <span class="absolute top-0.5 w-4 h-4 rounded-full transition-all {ss.enabled ? 'left-5 bg-[var(--color-success)]' : 'left-0.5 bg-[var(--color-text-muted)]'}"></span>
          </button>
        </div>
        <p class="text-xs text-[var(--color-text-muted)]">Force safe-search mode on supported engines by redirecting their DNS to safe endpoints.</p>
      </div>
    </div>

    {#if ss.enabled}
      <div class="grid grid-cols-2 sm:grid-cols-3 gap-2 pl-9">
        {#each ENGINES as engine}
          {#if engine in ss}
            <label class="flex items-center gap-2 text-xs">
              <input type="checkbox" bind:checked={ss[engine]} onchange={saveSafeSearch} />
              <span class="capitalize">{engine}</span>
            </label>
          {/if}
        {/each}
      </div>
    {/if}
  </div>
</div>
