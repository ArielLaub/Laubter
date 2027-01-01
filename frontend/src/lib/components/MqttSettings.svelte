<script lang="ts">
  /**
   * Home Assistant / MQTT settings — broker config plus a live view of what the
   * router is publishing (served by server/src/plugins/mqtt.ts).
   */
  import { onMount, onDestroy } from 'svelte';
  import { api } from '#lib/api/client.ts';
  import { Radio, RefreshCw, Save } from '@lucide/svelte';

  interface MqttConfig { enabled: boolean; broker: string; port: number; username: string; hasPassword: boolean; prefix: string; interval: number; }
  interface Entity { id: string; name: string; component: string; unit: string; value: string | null; }
  interface MqttStatus { enabled: boolean; connected: boolean; lastPublish: number | null; lastError: string | null; broker: string | null; entities: Entity[]; }

  let { input, label }: { input: string; label: string } = $props();

  let config = $state<MqttConfig>({ enabled: false, broker: '', port: 1883, username: '', hasPassword: false, prefix: 'router', interval: 10 });
  let password = $state('');
  let status = $state<MqttStatus | null>(null);
  let saving = $state(false);
  let republishing = $state(false);
  let message = $state('');
  let poll: ReturnType<typeof setInterval> | undefined;

  async function loadConfig() {
    config = await api<MqttConfig>('/api/mqtt/config').catch(() => config);
  }

  async function loadStatus() {
    status = await api<MqttStatus>('/api/mqtt/status').catch(() => status);
  }

  async function save() {
    saving = true; message = '';
    try {
      const body: Record<string, unknown> = {
        enabled: config.enabled, broker: config.broker, port: Number(config.port),
        username: config.username, prefix: config.prefix, interval: Number(config.interval),
      };
      if (password) body.password = password;
      await api('/api/mqtt/config', { method: 'PUT', body: JSON.stringify(body) });
      password = '';
      message = 'Saved — reconnecting…';
      await loadConfig();
      setTimeout(loadStatus, 2500);
    } catch (e) {
      message = `Save failed: ${e}`;
    } finally {
      saving = false;
    }
  }

  async function republish() {
    republishing = true;
    await api('/api/mqtt/republish', { method: 'POST' }).catch(() => {});
    setTimeout(async () => { await loadStatus(); republishing = false; }, 2500);
  }

  function ago(ts: number | null): string {
    if (!ts) return 'never';
    const s = Math.round((Date.now() - ts) / 1000);
    return s < 60 ? `${s}s ago` : `${Math.round(s / 60)}m ago`;
  }

  function display(e: Entity): string {
    if (e.value === null) return '—';
    if (e.component === 'binary_sensor') return e.value === 'ON' ? 'Connected' : 'Disconnected';
    if (e.id === 'last_boot') return new Date(e.value).toLocaleString();
    return e.unit ? `${e.value} ${e.unit}` : e.value;
  }

  onMount(async () => {
    await Promise.all([loadConfig(), loadStatus()]);
    poll = setInterval(loadStatus, 5000);
  });
  onDestroy(() => clearInterval(poll));
</script>

<div class="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
  <!-- Broker config -->
  <div class="card p-5">
    <div class="flex items-center justify-between mb-4">
      <div class="flex items-center gap-2">
        <Radio size={16} class="text-[var(--color-accent-light)]" />
        <span class="text-sm font-semibold text-[var(--color-text-primary)]">MQTT Broker</span>
      </div>
      <label class="flex items-center gap-2 text-sm text-[var(--color-text-secondary)] cursor-pointer">
        <input type="checkbox" class="accent-[var(--color-accent)]" bind:checked={config.enabled} />
        Publish to Home Assistant
      </label>
    </div>
    <p class="text-xs text-[var(--color-text-muted)] mb-4">
      Router stats are published with MQTT discovery, so they appear in Home Assistant automatically under the
      <span class="text-[var(--color-text-secondary)]">Laubter Router</span> device.
    </p>

    <div class="grid grid-cols-3 gap-3">
      <div class="col-span-2">
        <label class={label} for="mqtt-broker">Broker host</label>
        <input id="mqtt-broker" class="{input} font-mono" bind:value={config.broker} placeholder="192.168.50.50" />
      </div>
      <div>
        <label class={label} for="mqtt-port">Port</label>
        <input id="mqtt-port" type="number" class="{input} font-mono" bind:value={config.port} />
      </div>
      <div class="col-span-3 sm:col-span-1">
        <label class={label} for="mqtt-user">Username</label>
        <input id="mqtt-user" class={input} bind:value={config.username} autocomplete="off" />
      </div>
      <div class="col-span-3 sm:col-span-2">
        <label class={label} for="mqtt-pass">Password</label>
        <input id="mqtt-pass" type="password" class={input} bind:value={password} autocomplete="new-password"
          placeholder={config.hasPassword ? '•••••••• (saved — leave blank to keep)' : ''} />
      </div>
      <div class="col-span-2">
        <label class={label} for="mqtt-prefix">Topic prefix</label>
        <input id="mqtt-prefix" class="{input} font-mono" bind:value={config.prefix} />
      </div>
      <div>
        <label class={label} for="mqtt-interval">Interval (s)</label>
        <input id="mqtt-interval" type="number" min="5" class="{input} font-mono" bind:value={config.interval} />
      </div>
    </div>

    <div class="flex items-center justify-between mt-4 gap-3">
      <span class="text-xs text-[var(--color-text-muted)] truncate">{message}</span>
      <button class="px-4 py-1.5 rounded-lg text-sm font-medium bg-[var(--color-accent)] text-white hover:brightness-110 disabled:opacity-50 flex items-center gap-1.5 shrink-0"
        disabled={saving} onclick={save}>
        <Save size={13} /> {saving ? 'Saving…' : 'Save'}
      </button>
    </div>
  </div>

  <!-- Live status -->
  <div class="card overflow-hidden">
    <div class="flex items-center justify-between px-5 py-3 border-b border-[var(--color-border)]">
      <div class="flex items-center gap-2">
        <span class="w-2 h-2 rounded-full {status?.connected ? 'bg-[var(--color-success)]' : status?.enabled ? 'bg-[var(--color-danger)]' : 'bg-[var(--color-text-muted)]'}"></span>
        <span class="text-sm font-semibold text-[var(--color-text-primary)]">
          {status?.connected ? 'Connected' : status?.enabled ? 'Disconnected' : 'Disabled'}
        </span>
        {#if status?.broker}<span class="text-xs font-mono text-[var(--color-text-muted)]">{status.broker}</span>{/if}
      </div>
      <button class="px-2.5 py-1 rounded-lg text-xs font-medium bg-[var(--color-surface-700)] text-[var(--color-text-primary)] hover:bg-[var(--color-surface-600)] disabled:opacity-50 flex items-center gap-1.5"
        disabled={republishing || !status?.connected} onclick={republish} title="Re-send discovery and current values">
        <RefreshCw size={12} class={republishing ? 'animate-spin' : ''} /> Re-send to HA
      </button>
    </div>
    {#if status?.lastError}
      <div class="px-5 py-2 text-xs text-[var(--color-danger)] border-b border-[var(--color-border)]">{status.lastError}</div>
    {/if}
    <div class="px-5 py-2 text-[11px] text-[var(--color-text-muted)] uppercase tracking-wider">
      Published values · updated {ago(status?.lastPublish ?? null)}
    </div>
    <div class="pb-2">
      {#each status?.entities ?? [] as e (e.id)}
        <div class="flex items-center justify-between px-5 py-1.5 text-sm">
          <span class="text-[var(--color-text-secondary)]">{e.name}</span>
          <span class="font-mono text-[var(--color-text-primary)] tabular-nums">{display(e)}</span>
        </div>
      {/each}
    </div>
  </div>
</div>
