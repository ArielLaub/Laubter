<script lang="ts">
  /**
   * Blocked services grid — toggle one-click blocks for popular services
   * (TikTok, Facebook, Reddit, etc.). AGH ships a curated list of service
   * IDs each backed by a pre-built rule set.
   *
   * The same UI pattern as AGH's web UI: clickable cards with the service
   * icon. Selected services are stored as an array of IDs in AGH config.
   */
  import { onMount } from 'svelte';
  import { api } from '#lib/api/client.ts';
  import { Save, Search } from '@lucide/svelte';

  interface Service { id: string; name: string; icon_svg?: string; rules?: string[]; }
  /**
   * AGH schedule shape: per-day window during which the blocked services
   * are PAUSED (i.e. accessible). Value is `null` (no pause for that day)
   * or `{ start, end }` in seconds since midnight (0..86400).
   */
  type DayWindow = { start: number; end: number } | null;
  interface Schedule {
    time_zone?: string;
    sun?: DayWindow; mon?: DayWindow; tue?: DayWindow;
    wed?: DayWindow; thu?: DayWindow; fri?: DayWindow; sat?: DayWindow;
  }

  let allServices = $state<Service[]>([]);
  let blockedIds = $state<string[]>([]);
  let originalIds = $state<string[]>([]);
  let schedule = $state<Schedule | null>(null);
  let originalSchedule = $state<Schedule | null>(null);
  let scheduleEnabled = $state(false);
  let saving = $state(false);
  let search = $state('');

  const DAYS: Array<{ key: keyof Schedule; label: string }> = [
    { key: 'sun', label: 'Sun' }, { key: 'mon', label: 'Mon' }, { key: 'tue', label: 'Tue' },
    { key: 'wed', label: 'Wed' }, { key: 'thu', label: 'Thu' }, { key: 'fri', label: 'Fri' },
    { key: 'sat', label: 'Sat' },
  ];

  async function load() {
    type Resp = { ids?: string[]; schedule?: Schedule | null };
    const [allRes, currentRes] = await Promise.all([
      api<{ blocked_services: Service[] }>('/api/dns/blocked-services/all').catch(() => ({ blocked_services: [] })),
      api<Resp>('/api/dns/blocked-services').catch(() => ({} as Resp)),
    ]);
    allServices = allRes.blocked_services ?? [];
    blockedIds = currentRes.ids ?? [];
    originalIds = [...blockedIds];
    schedule = currentRes.schedule ?? { time_zone: 'Local' };
    originalSchedule = JSON.parse(JSON.stringify(schedule));
    scheduleEnabled = !!(schedule && DAYS.some(d => schedule![d.key]));
  }

  async function save() {
    saving = true;
    try {
      // When schedule is off, clear all per-day windows but preserve time_zone
      // (AGH still wants the envelope present).
      const out: Schedule = scheduleEnabled
        ? schedule!
        : { time_zone: schedule?.time_zone ?? 'Local' };
      await api('/api/dns/blocked-services', {
        method: 'PUT',
        body: JSON.stringify({ ids: blockedIds, schedule: out })
      });
      originalIds = [...blockedIds];
      originalSchedule = JSON.parse(JSON.stringify(out));
      schedule = out;
    } catch (e) {
      alert(`Failed: ${e instanceof Error ? e.message : e}`);
    } finally {
      saving = false;
    }
  }

  function toggle(id: string) {
    blockedIds = blockedIds.includes(id) ? blockedIds.filter(x => x !== id) : [...blockedIds, id];
  }

  // Helpers for time-of-day editing — convert between "HH:MM" and seconds.
  function secsToHHMM(s: number): string {
    const h = Math.floor(s / 3600).toString().padStart(2, '0');
    const m = Math.floor((s % 3600) / 60).toString().padStart(2, '0');
    return `${h}:${m}`;
  }
  function hhmmToSecs(s: string): number {
    const [h, m] = s.split(':').map(Number);
    return (h || 0) * 3600 + (m || 0) * 60;
  }

  function toggleDay(key: keyof Schedule) {
    if (!schedule) return;
    if (schedule[key]) {
      // Disable that day.
      schedule = { ...schedule, [key]: null };
    } else {
      // Default window: 00:00–23:59 (full day pause).
      schedule = { ...schedule, [key]: { start: 0, end: 86340 } };
    }
  }
  function setDayStart(key: keyof Schedule, value: string) {
    if (!schedule || !schedule[key]) return;
    schedule = { ...schedule, [key]: { ...(schedule[key] as { start: number; end: number }), start: hhmmToSecs(value) } };
  }
  function setDayEnd(key: keyof Schedule, value: string) {
    if (!schedule || !schedule[key]) return;
    schedule = { ...schedule, [key]: { ...(schedule[key] as { start: number; end: number }), end: hhmmToSecs(value) } };
  }

  const filtered = $derived(
    allServices.filter(s => s.name.toLowerCase().includes(search.toLowerCase()))
      .sort((a, b) => a.name.localeCompare(b.name))
  );
  const dirty = $derived(
    blockedIds.length !== originalIds.length ||
    blockedIds.some(id => !originalIds.includes(id)) ||
    JSON.stringify(schedule) !== JSON.stringify(originalSchedule)
  );

  onMount(load);
</script>

<div class="space-y-4">
  <!-- Explanatory header so this isn't a wall of icons with no context. -->
  <div class="card p-4 space-y-1">
    <h2 class="text-base font-semibold">Blocked Services</h2>
    <p class="text-xs text-[var(--color-text-muted)] leading-relaxed">
      One-click blocks for popular services (TikTok, Facebook, Instagram, etc.). Each service comes with a curated list of domain rules maintained by AdGuard. Click a card to add or remove that service from the global block list — it applies to every client unless overridden in <strong>Clients</strong>.
    </p>
    <p class="text-xs text-[var(--color-text-muted)]">
      <span class="text-[var(--color-text-secondary)]">{blockedIds.length}</span> blocked of {allServices.length} available
    </p>
  </div>

  <div class="flex items-center justify-between gap-2">
    <div class="card p-3 flex items-center gap-2 flex-1 min-w-0">
      <Search size={14} class="text-[var(--color-text-muted)] flex-shrink-0" />
      <input type="text" bind:value={search} placeholder="Search services…"
        class="flex-1 min-w-0 bg-transparent outline-none text-sm" />
    </div>
    <button onclick={save} disabled={!dirty || saving}
      class="px-3 py-2 rounded-lg bg-[var(--color-accent)] text-white text-sm flex items-center gap-2 disabled:opacity-50 flex-shrink-0">
      <Save size={13} /> {saving ? 'Saving…' : (dirty ? 'Save changes' : 'Saved')}
    </button>
  </div>

  <!-- Pause schedule.
       AGH's blocked-services schedule defines a per-day window during which
       the blocks are PAUSED (services are accessible). Outside the window
       the global block list applies as normal. Use case: "block social media
       except after 7pm". -->
  <details class="card p-4 space-y-3" open={scheduleEnabled}>
    <summary class="cursor-pointer flex items-center justify-between gap-3">
      <div>
        <span class="text-sm font-semibold">Pause schedule</span>
        <span class="ml-2 text-xs text-[var(--color-text-muted)]">When set, blocked services are accessible during these windows.</span>
      </div>
      <label class="flex items-center gap-2 cursor-pointer text-xs"
        onclick={(e) => e.stopPropagation()}>
        <input type="checkbox" bind:checked={scheduleEnabled} />
        <span>Enable</span>
      </label>
    </summary>

    {#if scheduleEnabled && schedule}
      <div class="space-y-2 pt-2">
        {#each DAYS as d}
          {@const win = schedule[d.key] as { start: number; end: number } | null}
          <div class="flex items-center gap-3 text-sm">
            <button class="px-3 py-1 rounded text-xs border w-14
              {win ? 'bg-[var(--color-accent)]/12 text-[var(--color-accent-light)] border-[var(--color-accent)]' : 'border-[var(--color-border)] text-[var(--color-text-muted)]'}"
              onclick={() => toggleDay(d.key)}>
              {d.label}
            </button>
            {#if win}
              <input type="time" value={secsToHHMM(win.start)}
                onchange={(e) => setDayStart(d.key, (e.currentTarget as HTMLInputElement).value)}
                class="px-2 py-1 rounded bg-[var(--color-surface-900)] border border-[var(--color-border)] text-xs font-mono" />
              <span class="text-[var(--color-text-muted)]">–</span>
              <input type="time" value={secsToHHMM(win.end)}
                onchange={(e) => setDayEnd(d.key, (e.currentTarget as HTMLInputElement).value)}
                class="px-2 py-1 rounded bg-[var(--color-surface-900)] border border-[var(--color-border)] text-xs font-mono" />
            {:else}
              <span class="text-xs text-[var(--color-text-muted)]">— not paused</span>
            {/if}
          </div>
        {/each}
      </div>
    {/if}
  </details>

  <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2">
    {#each filtered as svc (svc.id)}
      {@const blocked = blockedIds.includes(svc.id)}
      <button onclick={() => toggle(svc.id)}
        class="service-card card p-3 text-left transition-all flex items-center gap-2.5 min-w-0 overflow-hidden
          {blocked ? 'is-blocked border-[var(--color-danger)]/40 bg-[rgba(239,68,68,0.06)]' : 'hover:border-[var(--color-accent)]/30'}">
        {#if svc.icon_svg}
          <!-- AGH returns icon_svg as a base64-encoded SVG string, NOT raw
               markup. Render via data: URL so the browser decodes it as an
               image rather than dumping the base64 text into the DOM. -->
          <img class="icon-slot {blocked ? 'opacity-60' : ''}" alt=""
            src={`data:image/svg+xml;base64,${svc.icon_svg}`} />
        {:else}
          <span class="icon-slot rounded bg-[var(--color-surface-700)] text-[10px] font-bold text-[var(--color-text-muted)] flex items-center justify-center">
            {svc.name.slice(0, 2).toUpperCase()}
          </span>
        {/if}
        <span class="text-sm font-medium truncate min-w-0 flex-1 {blocked ? 'text-[var(--color-danger)]' : 'text-[var(--color-text-primary)]'}">
          {svc.name}
        </span>
      </button>
    {:else}
      <div class="col-span-full py-8 text-center text-sm text-[var(--color-text-muted)]">
        {allServices.length === 0 ? 'Loading services…' : 'No matches'}
      </div>
    {/each}
  </div>
</div>

<style>
  /* Fixed icon slot — keeps service icons aligned regardless of source SVG dims. */
  .icon-slot {
    width: 24px;
    height: 24px;
    flex-shrink: 0;
    display: block;
    object-fit: contain;
  }
  .service-card.is-blocked .icon-slot {
    filter: grayscale(0.4);
  }
</style>
