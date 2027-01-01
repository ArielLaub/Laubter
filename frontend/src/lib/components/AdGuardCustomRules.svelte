<script lang="ts">
  /**
   * Custom rules editor for AdGuard Home.
   *
   * Backed by AGH's `user_rules` — a free-form list of ABP/uBlock-style rules
   * stored alongside the subscribed blocklists. Most-useful patterns:
   *
   *   @@||example.com^                  allow (whitelist) all subdomains of example.com
   *   @@||example.com^$important        same, marked important so it overrides blocklists
   *   ||tracker.evil.com^               block exact-match domain
   *   /\\b(ads|track)\\d+\\b/            regex-style filter
   *
   * For "site detects adblocker and won't load" issues, the typical fix is to
   * whitelist the *publisher* domain entirely (`@@||publisher.com^`) so AGH
   * never lies to it about the blocked third-party requests.
   */
  import { onMount } from 'svelte';
  import { api } from '#lib/api/client.ts';
  import { Save, AlertTriangle, BookOpen } from '@lucide/svelte';

  let rules = $state('');
  let originalRules = $state('');
  let saving = $state(false);
  let lastSaveOk = $state<null | boolean>(null);
  let showHelp = $state(false);

  $effect(() => { /* keep rules and originalRules in sync via load */ });

  async function load() {
    const r = await api<{ rules: string }>('/api/dns/user-rules').catch(() => ({ rules: '' }));
    rules = r.rules;
    originalRules = r.rules;
  }

  async function save() {
    saving = true;
    try {
      await api('/api/dns/user-rules', { method: 'PUT', body: JSON.stringify({ rules }) });
      originalRules = rules;
      lastSaveOk = true;
      setTimeout(() => lastSaveOk = null, 3000);
    } catch (e) {
      lastSaveOk = false;
      alert(`Failed to save: ${e instanceof Error ? e.message : e}`);
    } finally {
      saving = false;
    }
  }

  function discard() { rules = originalRules; }

  /** Quick-action helper — append a whitelist rule for a domain. */
  let domainInput = $state('');
  function whitelistDomain() {
    const d = domainInput.trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    if (!d) return;
    const rule = `@@||${d}^`;
    if (!rules.split('\n').includes(rule)) {
      rules = (rules ? rules + '\n' : '') + rule;
    }
    domainInput = '';
  }

  const dirty = $derived(rules !== originalRules);
  const ruleCount = $derived(rules.split('\n').filter(l => l.trim() && !l.trim().startsWith('!')).length);

  onMount(load);
</script>

<div class="space-y-4">
  <div class="flex items-center justify-between">
    <div>
      <h2 class="text-base font-semibold text-[var(--color-text-primary)]">Custom Rules</h2>
      <p class="text-xs text-[var(--color-text-muted)]">{ruleCount} active {ruleCount === 1 ? 'rule' : 'rules'} (excluding comments)</p>
    </div>
    <button class="text-xs text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)] flex items-center gap-1"
      onclick={() => showHelp = !showHelp}>
      <BookOpen size={13} /> {showHelp ? 'Hide' : 'Show'} syntax
    </button>
  </div>

  {#if showHelp}
    <div class="card p-4 text-xs text-[var(--color-text-secondary)] space-y-2">
      <p class="font-semibold text-[var(--color-text-primary)]">Common rules</p>
      <pre class="font-mono text-[11px] bg-[var(--color-surface-900)] p-3 rounded overflow-x-auto">! comment — lines starting with ! are ignored
@@||example.com^                  whitelist all subdomains of example.com
@@||example.com^$important        same, takes priority over any blocklist
||tracker.evil.com^               block exact domain + subdomains
||*.adservice.com^                block wildcard
@@||example.com^$client=192.0.2.1 whitelist only for a specific client</pre>
      <p>For sites that detect ad blockers and refuse to load, whitelist the publisher with <code class="font-mono">@@||publisher.com^</code> — AGH will pass all requests through unfiltered for that origin.</p>
    </div>
  {/if}

  <!-- Quick whitelist -->
  <div class="card p-4 flex items-center gap-2">
    <input type="text" bind:value={domainInput}
      onkeydown={(e) => { if (e.key === 'Enter') whitelistDomain(); }}
      placeholder="domain.com — quick whitelist"
      class="flex-1 px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)] text-sm font-mono outline-none focus:border-[var(--color-accent)]" />
    <button onclick={whitelistDomain} disabled={!domainInput.trim()}
      class="px-3 py-2 rounded-lg bg-[var(--color-surface-700)] text-sm disabled:opacity-50">
      Add @@||domain^
    </button>
  </div>

  <!-- Editor -->
  <div class="card overflow-hidden">
    <textarea bind:value={rules} rows="20"
      placeholder="# Add one rule per line.&#10;@@||example.com^"
      class="w-full px-4 py-3 bg-transparent font-mono text-xs leading-relaxed outline-none resize-y"
      style="min-height: 400px"></textarea>
  </div>

  <div class="flex justify-between items-center">
    <div class="text-xs">
      {#if lastSaveOk === true}
        <span class="text-[var(--color-success)]">Saved</span>
      {:else if lastSaveOk === false}
        <span class="text-[var(--color-danger)] flex items-center gap-1"><AlertTriangle size={12} /> Save failed</span>
      {:else if dirty}
        <span class="text-[var(--color-text-muted)]">Unsaved changes</span>
      {/if}
    </div>
    <div class="flex gap-2">
      <button onclick={discard} disabled={!dirty || saving}
        class="px-3 py-1.5 rounded-lg bg-[var(--color-surface-700)] text-sm disabled:opacity-50">
        Discard
      </button>
      <button onclick={save} disabled={!dirty || saving}
        class="px-3 py-1.5 rounded-lg bg-[var(--color-accent)] text-white text-sm flex items-center gap-2 disabled:opacity-50">
        <Save size={13} /> {saving ? 'Saving…' : 'Save rules'}
      </button>
    </div>
  </div>
</div>
