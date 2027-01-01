<script lang="ts">
  /**
   * DNS Rewrites — map domain → IP (or another domain) at the resolver level.
   *
   * Common uses:
   *   - Pin a hostname to a specific LAN IP (router.lan → 192.168.1.1)
   *   - Block ads via DNS by sending tracker.evil.com → 0.0.0.0
   *   - Redirect a public domain to a local service
   *
   * AGH stores rewrites as {domain, answer} pairs. Answer can be an IPv4,
   * IPv6, or another domain (CNAME-style).
   */
  import { onMount } from 'svelte';
  import { api } from '#lib/api/client.ts';
  import { Plus, Trash2, Edit2, Check, X } from '@lucide/svelte';

  interface Rewrite { domain: string; answer: string; }
  let rewrites = $state<Rewrite[]>([]);
  let newDomain = $state('');
  let newAnswer = $state('');
  let saving = $state(false);

  // In-place edit state. We track the *original* row (target) plus the
  // working values; PUT /api/dns/rewrites sends both halves so AGH can swap.
  let editingTarget = $state<Rewrite | null>(null);
  let editDomain = $state('');
  let editAnswer = $state('');

  async function load() {
    rewrites = await api<Rewrite[]>('/api/dns/rewrites').catch(() => []);
  }
  async function add() {
    const d = newDomain.trim();
    const a = newAnswer.trim();
    if (!d || !a) return;
    saving = true;
    try {
      await api('/api/dns/rewrites', { method: 'POST', body: JSON.stringify({ domain: d, answer: a }) });
      newDomain = ''; newAnswer = '';
      await load();
    } catch (e) { alert(`Failed: ${e instanceof Error ? e.message : e}`); }
    finally { saving = false; }
  }
  async function remove(r: Rewrite) {
    if (!confirm(`Remove rewrite for ${r.domain}?`)) return;
    await api('/api/dns/rewrites', { method: 'DELETE', body: JSON.stringify(r) });
    await load();
  }

  function startEdit(r: Rewrite) {
    editingTarget = r;
    editDomain = r.domain;
    editAnswer = r.answer;
  }
  function cancelEdit() { editingTarget = null; }
  async function saveEdit() {
    if (!editingTarget) return;
    const target = { ...editingTarget };
    const update = { domain: editDomain.trim(), answer: editAnswer.trim() };
    if (!update.domain || !update.answer) return;
    try {
      await api('/api/dns/rewrites', { method: 'PUT', body: JSON.stringify({ target, update }) });
      editingTarget = null;
      await load();
    } catch (e) { alert(`Failed: ${e instanceof Error ? e.message : e}`); }
  }

  onMount(load);
</script>

<div class="space-y-4">
  <div>
    <h2 class="text-base font-semibold">DNS Rewrites</h2>
    <p class="text-xs text-[var(--color-text-muted)]">Override DNS responses for specific domains.</p>
  </div>

  <div class="card p-4 flex flex-col sm:flex-row gap-2">
    <input type="text" bind:value={newDomain} placeholder="domain.com (or *.domain.com)"
      class="flex-1 px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)] text-sm font-mono" />
    <input type="text" bind:value={newAnswer} placeholder="192.168.1.50 or other.host.lan"
      onkeydown={(e) => e.key === 'Enter' && add()}
      class="flex-1 px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)] text-sm font-mono" />
    <button onclick={add} disabled={saving || !newDomain.trim() || !newAnswer.trim()}
      class="px-3 py-2 rounded-lg bg-[var(--color-accent)] text-white text-sm flex items-center gap-2 disabled:opacity-50">
      <Plus size={13} /> Add
    </button>
  </div>

  <div class="card overflow-hidden">
    {#if rewrites.length === 0}
      <div class="py-8 text-center text-sm text-[var(--color-text-muted)]">No rewrites configured.</div>
    {:else}
      <table class="w-full text-sm">
        <thead>
          <tr class="border-b border-[var(--color-border)] text-[11px] text-[var(--color-text-muted)] uppercase">
            <th class="text-left px-4 py-2">Domain</th>
            <th class="text-left px-4 py-2">Answer</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {#each rewrites as r (r.domain + r.answer)}
            {@const isEditing = editingTarget?.domain === r.domain && editingTarget?.answer === r.answer}
            <tr class="border-b border-[var(--color-border)]/30 hover:bg-white/[0.02]">
              {#if isEditing}
                <td class="px-4 py-1.5">
                  <input type="text" bind:value={editDomain}
                    class="px-2 py-1 rounded bg-[var(--color-surface-900)] border border-[var(--color-border)] font-mono text-xs w-full" />
                </td>
                <td class="px-4 py-1.5">
                  <input type="text" bind:value={editAnswer}
                    onkeydown={(e) => e.key === 'Enter' ? saveEdit() : e.key === 'Escape' ? cancelEdit() : null}
                    class="px-2 py-1 rounded bg-[var(--color-surface-900)] border border-[var(--color-border)] font-mono text-xs w-full" />
                </td>
                <td class="px-2 py-1.5 text-right whitespace-nowrap">
                  <button onclick={saveEdit} class="p-1 text-[var(--color-success)] hover:brightness-125" title="Save"><Check size={13} /></button>
                  <button onclick={cancelEdit} class="p-1 text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]" title="Cancel"><X size={13} /></button>
                </td>
              {:else}
                <td class="px-4 py-2 font-mono text-xs">{r.domain}</td>
                <td class="px-4 py-2 font-mono text-xs">{r.answer}</td>
                <td class="px-2 py-2 text-right whitespace-nowrap">
                  <button onclick={() => startEdit(r)} class="p-1 text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]" title="Edit"><Edit2 size={13} /></button>
                  <button onclick={() => remove(r)} class="p-1 text-[var(--color-text-muted)] hover:text-[var(--color-danger)]" title="Remove"><Trash2 size={13} /></button>
                </td>
              {/if}
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
  </div>
</div>
