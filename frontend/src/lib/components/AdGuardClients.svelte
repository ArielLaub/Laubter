<script lang="ts">
  /**
   * Persistent clients — named clients with per-client filtering rules.
   *
   * AGH separates "clients" (persistent, named) from "auto_clients" (live
   * IP discovery from query log). A persistent client lets you set:
   *   - identifiers: IPs, MAC addresses, CIDR ranges, hostnames, ClientIDs
   *   - per-client filtering on/off
   *   - per-client safebrowsing/parental/safesearch
   *   - per-client blocked_services list (overrides global)
   *   - per-client upstream DNS list
   *   - tags (user_admin, user_kid, device_phone, etc.)
   */
  import { onMount } from 'svelte';
  import { api } from '#lib/api/client.ts';
  import { Plus, Trash2, Edit2, X, Check } from '@lucide/svelte';

  interface Client {
    name: string;
    ids: string[];
    tags?: string[];
    use_global_settings?: boolean;
    filtering_enabled?: boolean;
    safebrowsing_enabled?: boolean;
    parental_enabled?: boolean;
    safesearch?: { enabled?: boolean };
    use_global_blocked_services?: boolean;
    blocked_services?: string[];
    upstreams?: string[];
  }
  interface AutoClient { ip: string; name?: string; source?: string; whois_info?: Record<string, string>; }

  let clients = $state<Client[]>([]);
  let autoClients = $state<AutoClient[]>([]);
  let supportedTags = $state<string[]>([]);
  let editing = $state<Client | null>(null);
  let editingIsNew = $state(false);
  let saving = $state(false);

  // OpenWRT DHCP-derived names (leases + static hosts) — used to give a
  // friendly label to auto-discovered clients that AGH only knows by IP.
  let dhcpNames = $state(new Map<string, string>());

  // Access list — global allow / deny / blocked-domain lists.
  // These are independent from persistent clients: this is AGH's gate at
  // the request boundary (who can query AGH at all + which hosts to refuse).
  interface AccessList { allowed_clients: string[]; disallowed_clients: string[]; blocked_hosts: string[]; }
  let access = $state<AccessList>({ allowed_clients: [], disallowed_clients: [], blocked_hosts: [] });
  let accessText = $state({ allowed: '', disallowed: '', blocked: '' });
  let accessDirty = $state(false);
  let accessSaving = $state(false);

  function syncAccessText() {
    accessText = {
      allowed: access.allowed_clients.join('\n'),
      disallowed: access.disallowed_clients.join('\n'),
      blocked: access.blocked_hosts.join('\n'),
    };
    accessDirty = false;
  }
  function lines(s: string): string[] {
    return s.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  }
  async function saveAccess() {
    accessSaving = true;
    try {
      const payload = {
        allowed_clients: lines(accessText.allowed),
        disallowed_clients: lines(accessText.disallowed),
        blocked_hosts: lines(accessText.blocked),
      };
      await api('/api/dns/access', { method: 'POST', body: JSON.stringify(payload) });
      access = { ...payload };
      accessDirty = false;
    } catch (e) { alert(`Failed: ${e instanceof Error ? e.message : e}`); }
    finally { accessSaving = false; }
  }

  function nameFor(a: AutoClient): string | undefined {
    return a.name || dhcpNames.get(a.ip) || a.whois_info?.orgname;
  }

  async function load() {
    type Resp = { clients?: Client[]; auto_clients?: AutoClient[]; supported_tags?: string[]; };
    type Lease = { mac: string; ip: string; hostname?: string };
    type StaticHost = { mac?: string | string[]; ip?: string; name?: string };

    const [data, leases, hosts, accessRes] = await Promise.all([
      api<Resp>('/api/dns/clients').catch(() => ({} as Resp)),
      api<Lease[]>('/api/dhcp/leases').catch(() => [] as Lease[]),
      api<StaticHost[]>('/api/dhcp/hosts').catch(() => [] as StaticHost[]),
      api<AccessList>('/api/dns/access').catch(() => ({ allowed_clients: [], disallowed_clients: [], blocked_hosts: [] })),
    ]);
    clients = data.clients ?? [];
    autoClients = data.auto_clients ?? [];
    supportedTags = data.supported_tags ?? [];

    const m = new Map<string, string>();
    for (const h of hosts) if (h.name && h.ip) m.set(h.ip, h.name);
    for (const l of leases) if (l.hostname && l.ip && !m.has(l.ip)) m.set(l.ip, l.hostname);
    dhcpNames = m;

    access = accessRes;
    syncAccessText();
  }

  function startNew() {
    editing = {
      name: '',
      ids: [],
      tags: [],
      use_global_settings: true,
      filtering_enabled: true,
      safebrowsing_enabled: false,
      parental_enabled: false,
      safesearch: { enabled: false },
      use_global_blocked_services: true,
      blocked_services: [],
      upstreams: [],
    };
    editingIsNew = true;
  }
  function startEdit(c: Client) {
    // Deep copy to avoid mutating the live row before save.
    editing = JSON.parse(JSON.stringify(c));
    editingIsNew = false;
  }
  function cancelEdit() { editing = null; }

  async function save() {
    if (!editing || !editing.name.trim() || editing.ids.length === 0) {
      alert('Name and at least one identifier (IP, MAC, hostname) required');
      return;
    }
    saving = true;
    try {
      if (editingIsNew) {
        await api('/api/dns/clients', { method: 'POST', body: JSON.stringify(editing) });
      } else {
        // Update payload uses original name as the key, body.data is the new state.
        await api('/api/dns/clients', { method: 'PUT', body: JSON.stringify({ name: editing.name, data: editing }) });
      }
      editing = null;
      await load();
    } catch (e) { alert(`Failed: ${e instanceof Error ? e.message : e}`); }
    finally { saving = false; }
  }

  async function remove(c: Client) {
    if (!confirm(`Delete client "${c.name}"?`)) return;
    await api('/api/dns/clients', { method: 'DELETE', body: JSON.stringify({ name: c.name }) });
    await load();
  }

  let newId = $state('');
  function addIdentifier() {
    if (!editing || !newId.trim()) return;
    editing.ids = [...editing.ids, newId.trim()];
    newId = '';
  }
  function removeIdentifier(idx: number) {
    if (!editing) return;
    editing.ids = editing.ids.filter((_, i) => i !== idx);
  }

  /** Promote an auto-discovered client to a persistent one (pre-fills the form). */
  function promoteAuto(a: AutoClient) {
    editing = {
      name: nameFor(a) || a.ip,
      ids: [a.ip],
      tags: [],
      use_global_settings: true,
      filtering_enabled: true,
      safebrowsing_enabled: false,
      parental_enabled: false,
      safesearch: { enabled: false },
      use_global_blocked_services: true,
      blocked_services: [],
      upstreams: [],
    };
    editingIsNew = true;
  }

  onMount(load);
</script>

<div class="space-y-4">
  <div class="flex items-center justify-between">
    <div>
      <h2 class="text-base font-semibold">Persistent Clients</h2>
      <p class="text-xs text-[var(--color-text-muted)]">{clients.length} configured · {autoClients.length} auto-discovered</p>
    </div>
    <button onclick={startNew}
      class="px-3 py-1.5 rounded-lg bg-[var(--color-accent)] text-white text-sm flex items-center gap-2">
      <Plus size={13} /> Add client
    </button>
  </div>

  <!-- Configured -->
  <div class="card overflow-hidden">
    {#if clients.length === 0}
      <div class="py-8 text-center text-sm text-[var(--color-text-muted)]">No persistent clients yet.</div>
    {:else}
      <table class="w-full text-sm">
        <thead>
          <tr class="border-b border-[var(--color-border)] text-[11px] text-[var(--color-text-muted)] uppercase">
            <th class="text-left px-4 py-2">Name</th>
            <th class="text-left px-4 py-2">Identifiers</th>
            <th class="text-left px-4 py-2">Tags</th>
            <th class="text-left px-4 py-2">Filtering</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {#each clients as c (c.name)}
            <tr class="border-b border-[var(--color-border)]/30 hover:bg-white/[0.02]">
              <td class="px-4 py-2 font-medium">{c.name}</td>
              <td class="px-4 py-2 font-mono text-[11px] text-[var(--color-text-muted)]">{c.ids.join(', ')}</td>
              <td class="px-4 py-2 text-[11px]">
                {#each c.tags ?? [] as t}<span class="inline-block px-1.5 py-0.5 mr-1 rounded bg-[var(--color-surface-700)] text-[10px]">{t}</span>{/each}
              </td>
              <td class="px-4 py-2 text-xs">
                {c.use_global_settings ? 'Global' : (c.filtering_enabled ? 'On' : 'Off')}
              </td>
              <td class="px-4 py-2 text-right whitespace-nowrap">
                <button onclick={() => startEdit(c)} class="p-1 text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]"><Edit2 size={13} /></button>
                <button onclick={() => remove(c)} class="p-1 text-[var(--color-text-muted)] hover:text-[var(--color-danger)]"><Trash2 size={13} /></button>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
  </div>

  <!-- Auto-discovered -->
  {#if autoClients.length}
    <div>
      <h3 class="text-sm font-semibold mb-2 text-[var(--color-text-secondary)]">Auto-discovered</h3>
      <div class="card overflow-hidden">
        <table class="w-full text-sm">
          <tbody>
            {#each autoClients.slice(0, 30) as a}
              {@const name = nameFor(a)}
              <tr class="border-b border-[var(--color-border)]/30 hover:bg-white/[0.02]">
                <td class="px-4 py-2 font-mono text-xs">{a.ip}</td>
                <td class="px-4 py-2 text-xs text-[var(--color-text-secondary)]">{name ?? '—'}</td>
                <td class="px-4 py-2 text-[10px] text-[var(--color-text-muted)]">{a.source ?? ''}</td>
                <td class="px-4 py-2 text-right">
                  <button onclick={() => promoteAuto(a)} class="text-xs text-[var(--color-accent-light)] hover:underline">Make persistent</button>
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    </div>
  {/if}

  <!-- Access list — global gate on who can query AGH and which hosts AGH refuses -->
  <div class="card p-5 space-y-4">
    <div class="flex items-center justify-between">
      <div>
        <h3 class="text-sm font-semibold">Access list</h3>
        <p class="text-xs text-[var(--color-text-muted)]">
          Global request-level controls. Allowed/disallowed clients gate <em>who can use AGH at all</em>; blocked hosts are domains AGH refuses to resolve for everyone.
        </p>
      </div>
      <button onclick={saveAccess} disabled={!accessDirty || accessSaving}
        class="px-3 py-1.5 rounded-lg bg-[var(--color-accent)] text-white text-sm disabled:opacity-50 flex-shrink-0">
        {accessSaving ? 'Saving…' : (accessDirty ? 'Apply' : 'Saved')}
      </button>
    </div>

    <div class="grid grid-cols-1 md:grid-cols-3 gap-3 text-sm">
      <label class="flex flex-col gap-1">
        <span class="text-xs font-semibold text-[var(--color-text-secondary)]">Allowed clients</span>
        <span class="text-[10px] text-[var(--color-text-muted)]">If set, ONLY these can query AGH (IPs / CIDR / ClientIDs).</span>
        <textarea rows="6" bind:value={accessText.allowed} oninput={() => accessDirty = true}
          class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)] font-mono text-xs"></textarea>
      </label>
      <label class="flex flex-col gap-1">
        <span class="text-xs font-semibold text-[var(--color-text-secondary)]">Disallowed clients</span>
        <span class="text-[10px] text-[var(--color-text-muted)]">These cannot query AGH.</span>
        <textarea rows="6" bind:value={accessText.disallowed} oninput={() => accessDirty = true}
          class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)] font-mono text-xs"></textarea>
      </label>
      <label class="flex flex-col gap-1">
        <span class="text-xs font-semibold text-[var(--color-text-secondary)]">Blocked hosts</span>
        <span class="text-[10px] text-[var(--color-text-muted)]">Domains AGH refuses to resolve. One per line.</span>
        <textarea rows="6" bind:value={accessText.blocked} oninput={() => accessDirty = true}
          class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)] font-mono text-xs"></textarea>
      </label>
    </div>
  </div>

  <!-- Edit modal -->
  {#if editing}
    <div class="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center"
      onclick={cancelEdit}
      onkeydown={(e) => e.key === 'Escape' && cancelEdit()}
      role="presentation">
      <div class="card p-5 w-[600px] max-w-[95vw] max-h-[90vh] overflow-y-auto"
        onclick={(e) => e.stopPropagation()}
        role="dialog">
        <div class="flex items-center justify-between mb-4">
          <h3 class="text-base font-semibold">{editingIsNew ? 'Add' : 'Edit'} client</h3>
          <button onclick={cancelEdit} class="text-[var(--color-text-muted)]"><X size={16} /></button>
        </div>

        <div class="space-y-3 text-sm">
          <label class="flex flex-col gap-1">
            <span class="text-[var(--color-text-muted)] text-xs">Name</span>
            <input type="text" bind:value={editing.name}
              class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)]" />
          </label>

          <div>
            <span class="text-[var(--color-text-muted)] text-xs">Identifiers (IP, MAC, hostname, CIDR)</span>
            <div class="space-y-1 mt-1">
              {#each editing.ids as id, i}
                <div class="flex items-center gap-2">
                  <span class="flex-1 px-3 py-1.5 rounded bg-[var(--color-surface-900)] font-mono text-xs">{id}</span>
                  <button onclick={() => removeIdentifier(i)} class="text-[var(--color-text-muted)] hover:text-[var(--color-danger)]"><X size={13} /></button>
                </div>
              {/each}
              <div class="flex gap-2">
                <input type="text" bind:value={newId}
                  onkeydown={(e) => e.key === 'Enter' && (e.preventDefault(), addIdentifier())}
                  placeholder="192.168.1.50 / aa:bb:cc:dd:ee:ff / hostname"
                  class="flex-1 px-3 py-1.5 rounded bg-[var(--color-surface-900)] border border-[var(--color-border)] text-xs font-mono" />
                <button onclick={addIdentifier}
                  class="px-3 py-1.5 rounded bg-[var(--color-surface-700)] text-xs">Add</button>
              </div>
            </div>
          </div>

          <label class="flex items-center gap-2">
            <input type="checkbox" bind:checked={editing.use_global_settings} />
            <span>Use global settings</span>
          </label>

          {#if !editing.use_global_settings}
            <div class="grid grid-cols-2 gap-2 pl-5 border-l-2 border-[var(--color-border)]">
              <label class="flex items-center gap-2"><input type="checkbox" bind:checked={editing.filtering_enabled} /> Filtering</label>
              <label class="flex items-center gap-2"><input type="checkbox" bind:checked={editing.safebrowsing_enabled} /> Safe browsing</label>
              <label class="flex items-center gap-2"><input type="checkbox" bind:checked={editing.parental_enabled} /> Parental control</label>
              <label class="flex items-center gap-2"><input type="checkbox" bind:checked={editing.safesearch!.enabled} /> SafeSearch</label>
            </div>
          {/if}

          {#if supportedTags.length}
            <div>
              <span class="text-[var(--color-text-muted)] text-xs">Tags</span>
              <div class="flex flex-wrap gap-1 mt-1">
                {#each supportedTags as tag}
                  {@const active = (editing.tags ?? []).includes(tag)}
                  <button onclick={() => editing!.tags = active ? editing!.tags!.filter(t => t !== tag) : [...(editing!.tags ?? []), tag]}
                    class="px-2 py-0.5 rounded text-[11px] border
                      {active ? 'bg-[var(--color-accent)]/12 text-[var(--color-accent-light)] border-[var(--color-accent)]' : 'border-[var(--color-border)] text-[var(--color-text-muted)]'}">
                    {tag}
                  </button>
                {/each}
              </div>
            </div>
          {/if}
        </div>

        <div class="flex justify-end gap-2 mt-5">
          <button onclick={cancelEdit}
            class="px-3 py-1.5 rounded-lg bg-[var(--color-surface-700)] text-sm">Cancel</button>
          <button onclick={save} disabled={saving}
            class="px-3 py-1.5 rounded-lg bg-[var(--color-accent)] text-white text-sm flex items-center gap-2">
            <Check size={13} /> {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  {/if}
</div>
