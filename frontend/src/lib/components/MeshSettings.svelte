<script lang="ts">
  /**
   * Mesh-side settings panel — exposes ASUS Administration & advanced wireless
   * settings as a flat tabbed UI. Lives inside the mesh page (per design intent
   * that all ASUS-related UI is co-located on the mesh page).
   *
   * Sections are pluggable: each is its own loadX/saveX pair plus a render
   * block. Adding a new ASUS settings page is mostly a copy/paste of one
   * section here + a corresponding endpoint in plugins/aimesh.ts.
   */
  import { onMount } from 'svelte';
  import { api } from '#lib/api/client.ts';
  import { Server, Wifi, Shield, Activity, Cpu, Save, Download, RefreshCw, AlertTriangle } from '@lucide/svelte';

  type SubTab = 'system' | 'firmware' | 'wifi-advanced' | 'mac-filter' | 'smart-connect' | 'switch' | 'backup';
  let subTab = $state<SubTab>('system');

  // Band indices the master actually has — driven by /api/mesh/bands which
  // reads `wl_nband_info()`. Used so we don't render config for nonexistent
  // radios (e.g. wl2 on a dual-band master).
  let availableBands = $state<number[]>([]);
  async function loadBands() {
    if (availableBands.length) return;
    const r = await api<{ bands: number[] }>('/api/mesh/bands').catch(() => ({ bands: [0, 1] }));
    availableBands = r.bands;
  }

  // ============================================================
  // System
  // ============================================================
  interface SystemConfig {
    timezone: string; dstEnabled: boolean; dstStart: string; dstEnd: string;
    ntpServer: string;
    telnetEnabled: boolean;
    sshMode: 0 | 1 | 2; sshPort: number; sshPasswordAuth: boolean; sshAuthKeys: string;
    httpLanPort: number; httpsLanPort: number; httpEnable: 0 | 1 | 2;
    httpAutoLogout: number;
    captchaEnabled: boolean; powerSaveMode: 0 | 1 | 2;
    rebootSchedule: { enabled: boolean; days: string; hour: number; minute: number };
  }
  let systemCfg = $state<SystemConfig | null>(null);
  let systemDirty = $state(false);
  let systemSaving = $state(false);

  async function loadSystem() {
    systemCfg = await api<SystemConfig>('/api/mesh/system').catch(() => null);
    systemDirty = false;
  }
  async function saveSystem() {
    if (!systemCfg) return;
    systemSaving = true;
    try {
      await api('/api/mesh/system', { method: 'PUT', body: JSON.stringify(systemCfg) });
      systemDirty = false;
    } finally { systemSaving = false; }
  }
  function setDays(idx: number, on: boolean) {
    if (!systemCfg) return;
    const arr = systemCfg.rebootSchedule.days.padEnd(7, '0').split('');
    arr[idx] = on ? '1' : '0';
    systemCfg.rebootSchedule.days = arr.join('');
    systemDirty = true;
  }

  // ============================================================
  // Firmware
  // ============================================================
  interface FirmwareStatus {
    current: string; latest: string; autoCheckEnabled: boolean;
    lastCheckedAt: number; betaChannel: boolean; checkTime: string; checking: boolean;
  }
  let fw = $state<FirmwareStatus | null>(null);
  let fwChecking = $state(false);

  async function loadFirmware() {
    fw = await api<FirmwareStatus>('/api/mesh/firmware').catch(() => null);
  }
  async function triggerFwCheck() {
    fwChecking = true;
    try {
      await api('/api/mesh/firmware/check', { method: 'POST' });
      // Poll for result
      for (let i = 0; i < 20; i++) {
        await new Promise(r => setTimeout(r, 3000));
        await loadFirmware();
        if (fw && !fw.checking) break;
      }
    } finally { fwChecking = false; }
  }

  // ============================================================
  // WiFi Advanced (per band)
  // ============================================================
  interface WifiAdv {
    bandIndex: number; band: string;
    radioEnabled: boolean; scheduleEnabled: boolean; schedule: string; apIsolate: boolean;
    txPower: number; rssiThreshold: number;
    muMimo: boolean; ofdma: 0 | 1 | 2 | 3;
    txBeamforming: boolean; txBeamformingI: boolean;
    beaconInterval: number; rtsThreshold: number; fragThreshold: number; dtim: number;
    wmm: 'on' | 'off' | 'auto'; wmmNoAck: boolean; wmmApsd: boolean;
  }
  let wifiAdv = $state<WifiAdv[]>([]);
  let wifiAdvDirty = $state<Record<number, boolean>>({});

  async function loadWifiAdv() {
    await loadBands();
    const results = await Promise.all(availableBands.map(b =>
      api<WifiAdv>(`/api/mesh/wifi-advanced/${b}`).catch(() => null)
    ));
    wifiAdv = results.filter((x): x is WifiAdv => !!x);
    wifiAdvDirty = {};
  }
  async function saveWifiAdv(b: number) {
    const cfg = wifiAdv.find(w => w.bandIndex === b);
    if (!cfg) return;
    await api(`/api/mesh/wifi-advanced/${b}`, { method: 'PUT', body: JSON.stringify(cfg) });
    wifiAdvDirty[b] = false;
  }

  // ============================================================
  // MAC Filter
  // ============================================================
  interface MacFilter { bandIndex: number; band: string; mode: 'disabled' | 'allow' | 'deny'; list: string[]; }
  let macFilter = $state<MacFilter[]>([]);
  let macInputs = $state<Record<number, string>>({});

  async function loadMacFilter() {
    await loadBands();
    const results = await Promise.all(availableBands.map(b =>
      api<MacFilter>(`/api/mesh/mac-filter/${b}`).catch(() => null)
    ));
    macFilter = results.filter((x): x is MacFilter => !!x);
  }
  async function saveMacFilter(b: number) {
    const cfg = macFilter.find(m => m.bandIndex === b);
    if (!cfg) return;
    await api(`/api/mesh/mac-filter/${b}`, { method: 'PUT', body: JSON.stringify({ mode: cfg.mode, list: cfg.list }) });
  }
  function addMac(b: number) {
    const m = (macInputs[b] ?? '').trim();
    if (!/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/i.test(m)) { alert('Invalid MAC address'); return; }
    const cfg = macFilter.find(c => c.bandIndex === b);
    if (cfg) { cfg.list = [...cfg.list, m.toUpperCase()]; macInputs[b] = ''; }
  }
  function removeMac(b: number, mac: string) {
    const cfg = macFilter.find(c => c.bandIndex === b);
    if (cfg) cfg.list = cfg.list.filter(m => m !== mac);
  }

  // ============================================================
  // Smart Connect
  // ============================================================
  interface SmartConnect {
    windowSeconds: number; attempts: number; dwellSeconds: number; bounceDetect: string;
    steeringPolicy: Record<string, string>;
    staSelectPolicy: Record<string, string>;
    ifSelectPolicy: Record<string, string>;
    ifQualifyPolicy: Record<string, string>;
  }
  let smart = $state<SmartConnect | null>(null);
  let smartDirty = $state(false);

  async function loadSmart() {
    smart = await api<SmartConnect>('/api/mesh/smart-connect').catch(() => null);
    smartDirty = false;
  }
  async function saveSmart() {
    if (!smart) return;
    await api('/api/mesh/smart-connect', { method: 'PUT', body: JSON.stringify(smart) });
    smartDirty = false;
  }

  // ============================================================
  // Switch Control
  // ============================================================
  interface SwitchCtrl {
    jumboFrames: boolean; ctfEnabled: boolean; qcaSfe: boolean; hwnat: boolean;
    groDisabled: boolean; lacpEnabled: boolean; bondingPolicy: number; aqrLinkSpeed: number;
  }
  let sw = $state<SwitchCtrl | null>(null);
  let swDirty = $state(false);

  async function loadSwitch() {
    sw = await api<SwitchCtrl>('/api/mesh/switch').catch(() => null);
    swDirty = false;
  }
  async function saveSwitch() {
    if (!sw) return;
    if (!confirm('Switch Control changes require a router reboot. Continue?')) return;
    await api('/api/mesh/switch', { method: 'PUT', body: JSON.stringify(sw) });
    swDirty = false;
  }

  // ============================================================
  // Backup
  // ============================================================
  function downloadBackup() {
    window.location.href = '/api/mesh/settings-backup';
  }
  async function factoryReset() {
    if (!confirm('FACTORY RESET will erase all router settings. This cannot be undone. Continue?')) return;
    await api('/api/mesh/factory-reset', { method: 'POST' });
    alert('Factory reset triggered. Router rebooting.');
  }

  // Lazy-load on tab switch
  $effect(() => {
    if (subTab === 'system' && !systemCfg) loadSystem();
    if (subTab === 'firmware' && !fw) loadFirmware();
    if (subTab === 'wifi-advanced' && wifiAdv.length === 0) loadWifiAdv();
    if (subTab === 'mac-filter' && macFilter.length === 0) loadMacFilter();
    if (subTab === 'smart-connect' && !smart) loadSmart();
    if (subTab === 'switch' && !sw) loadSwitch();
  });

  const TABS: { id: SubTab; label: string; icon: typeof Server }[] = [
    { id: 'system', label: 'System', icon: Server },
    { id: 'firmware', label: 'Firmware', icon: Cpu },
    { id: 'wifi-advanced', label: 'WiFi Pro', icon: Wifi },
    { id: 'mac-filter', label: 'MAC Filter', icon: Shield },
    { id: 'smart-connect', label: 'Smart Connect', icon: Activity },
    { id: 'switch', label: 'Switch / HW NAT', icon: Cpu },
    { id: 'backup', label: 'Backup', icon: Save },
  ];

  const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
</script>

<div class="space-y-4">
  <!-- Sub-tabs -->
  <div class="flex gap-1 p-1 rounded-xl bg-[var(--color-surface-800)] border border-[var(--color-border)] overflow-x-auto">
    {#each TABS as t}
      <button class="px-3 py-1.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap flex items-center gap-2
        {subTab === t.id ? 'bg-[var(--color-accent)]/12 text-[var(--color-accent-light)]' : 'text-[var(--color-text-muted)] hover:text-[var(--color-text-primary)]'}"
        onclick={() => subTab = t.id}>
        <t.icon size={14} /> {t.label}
      </button>
    {/each}
  </div>

  <!-- System -->
  {#if subTab === 'system'}
    {#if systemCfg}
      <div class="p-5 rounded-xl bg-[var(--color-surface-800)] border border-[var(--color-border)] space-y-5">
        <h3 class="text-base font-semibold">Time & NTP</h3>
        <div class="grid grid-cols-2 gap-4 text-sm">
          <label class="flex flex-col gap-1">
            <span class="text-[var(--color-text-muted)]">Timezone (ASUS string)</span>
            <input type="text" bind:value={systemCfg.timezone} oninput={() => systemDirty = true}
              class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)]" />
          </label>
          <label class="flex flex-col gap-1">
            <span class="text-[var(--color-text-muted)]">NTP server</span>
            <input type="text" bind:value={systemCfg.ntpServer} oninput={() => systemDirty = true}
              class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)]" />
          </label>
          <label class="flex items-center gap-2">
            <input type="checkbox" bind:checked={systemCfg.dstEnabled} onchange={() => systemDirty = true} />
            <span>Daylight Saving Time</span>
          </label>
        </div>

        <div class="border-t border-[var(--color-border)] pt-4">
          <h3 class="text-base font-semibold mb-3">Remote Access</h3>
          <div class="grid grid-cols-2 gap-4 text-sm">
            <label class="flex items-center gap-2">
              <input type="checkbox" bind:checked={systemCfg.telnetEnabled} onchange={() => systemDirty = true} />
              <span>Telnet (port 23)</span>
            </label>
            <label class="flex flex-col gap-1">
              <span class="text-[var(--color-text-muted)]">SSH</span>
              <select bind:value={systemCfg.sshMode} onchange={() => systemDirty = true}
                class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)]">
                <option value={0}>Disabled</option>
                <option value={1}>LAN + WAN</option>
                <option value={2}>LAN only</option>
              </select>
            </label>
            <label class="flex flex-col gap-1">
              <span class="text-[var(--color-text-muted)]">SSH port</span>
              <input type="number" bind:value={systemCfg.sshPort} oninput={() => systemDirty = true}
                class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)]" />
            </label>
            <label class="flex items-center gap-2">
              <input type="checkbox" bind:checked={systemCfg.sshPasswordAuth} onchange={() => systemDirty = true} />
              <span>Allow SSH password auth</span>
            </label>
            <label class="flex flex-col gap-1 col-span-2">
              <span class="text-[var(--color-text-muted)]">SSH authorized keys</span>
              <textarea rows="4" bind:value={systemCfg.sshAuthKeys} oninput={() => systemDirty = true}
                class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)] font-mono text-xs"></textarea>
            </label>
          </div>
        </div>

        <div class="border-t border-[var(--color-border)] pt-4">
          <h3 class="text-base font-semibold mb-3">Web UI</h3>
          <div class="grid grid-cols-2 gap-4 text-sm">
            <label class="flex flex-col gap-1">
              <span class="text-[var(--color-text-muted)]">HTTP port</span>
              <input type="number" bind:value={systemCfg.httpLanPort} oninput={() => systemDirty = true}
                class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)]" />
            </label>
            <label class="flex flex-col gap-1">
              <span class="text-[var(--color-text-muted)]">HTTPS port</span>
              <input type="number" bind:value={systemCfg.httpsLanPort} oninput={() => systemDirty = true}
                class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)]" />
            </label>
            <label class="flex flex-col gap-1">
              <span class="text-[var(--color-text-muted)]">Access mode</span>
              <select bind:value={systemCfg.httpEnable} onchange={() => systemDirty = true}
                class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)]">
                <option value={0}>HTTP only</option>
                <option value={1}>HTTPS only</option>
                <option value={2}>Both</option>
              </select>
            </label>
            <label class="flex flex-col gap-1">
              <span class="text-[var(--color-text-muted)]">Auto-logout (minutes)</span>
              <input type="number" bind:value={systemCfg.httpAutoLogout} oninput={() => systemDirty = true}
                class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)]" />
            </label>
            <label class="flex items-center gap-2">
              <input type="checkbox" bind:checked={systemCfg.captchaEnabled} onchange={() => systemDirty = true} />
              <span>Login captcha</span>
            </label>
          </div>
        </div>

        <div class="border-t border-[var(--color-border)] pt-4">
          <h3 class="text-base font-semibold mb-3">Scheduled Reboot</h3>
          <div class="space-y-3 text-sm">
            <label class="flex items-center gap-2">
              <input type="checkbox" bind:checked={systemCfg.rebootSchedule.enabled} onchange={() => systemDirty = true} />
              <span>Enable scheduled reboot</span>
            </label>
            <div class="flex gap-2">
              {#each DAY_LABELS as day, i}
                <button type="button" class="px-3 py-1 rounded text-xs border
                  {systemCfg.rebootSchedule.days[i] === '1'
                    ? 'bg-[var(--color-accent)]/12 text-[var(--color-accent-light)] border-[var(--color-accent)]'
                    : 'border-[var(--color-border)] text-[var(--color-text-muted)]'}"
                  onclick={() => setDays(i, systemCfg!.rebootSchedule.days[i] !== '1')}>
                  {day}
                </button>
              {/each}
            </div>
            <div class="flex items-center gap-2">
              <input type="number" min="0" max="23" bind:value={systemCfg.rebootSchedule.hour} oninput={() => systemDirty = true}
                class="w-16 px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)]" />
              <span>:</span>
              <input type="number" min="0" max="59" bind:value={systemCfg.rebootSchedule.minute} oninput={() => systemDirty = true}
                class="w-16 px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)]" />
            </div>
          </div>
        </div>

        <div class="flex justify-end gap-2 pt-2 border-t border-[var(--color-border)]">
          <button disabled={!systemDirty || systemSaving} onclick={saveSystem}
            class="px-4 py-2 rounded-lg bg-[var(--color-accent)] text-white text-sm font-medium disabled:opacity-50 flex items-center gap-2">
            <Save size={14} /> {systemSaving ? 'Saving…' : 'Apply'}
          </button>
        </div>
      </div>
    {:else}
      <div class="text-sm text-[var(--color-text-muted)]">Loading system config…</div>
    {/if}
  {/if}

  <!-- Firmware -->
  {#if subTab === 'firmware'}
    {#if fw}
      <div class="p-5 rounded-xl bg-[var(--color-surface-800)] border border-[var(--color-border)] space-y-4">
        <div class="flex items-baseline justify-between">
          <h3 class="text-base font-semibold">Firmware</h3>
          <span class="text-xs text-[var(--color-text-muted)]">Current: <span class="font-mono">{fw.current || 'unknown'}</span></span>
        </div>
        {#if fw.latest}
          <div class="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-sm flex items-center gap-2">
            <AlertTriangle size={16} class="text-amber-400" />
            New firmware available: <span class="font-mono">{fw.latest}</span>
          </div>
        {/if}
        <div class="grid grid-cols-2 gap-4 text-sm">
          <label class="flex items-center gap-2">
            <input type="checkbox" bind:checked={fw.autoCheckEnabled} />
            <span>Auto-check enabled</span>
          </label>
          <label class="flex items-center gap-2">
            <input type="checkbox" bind:checked={fw.betaChannel} />
            <span>Beta channel</span>
          </label>
        </div>
        <div class="flex gap-2">
          <button onclick={triggerFwCheck} disabled={fwChecking}
            class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)] text-sm flex items-center gap-2">
            <RefreshCw size={14} class={fwChecking ? 'animate-spin' : ''} /> {fwChecking ? 'Checking…' : 'Check now'}
          </button>
          <button onclick={() => api('/api/mesh/firmware/policy', { method: 'PUT', body: JSON.stringify({ autoCheckEnabled: fw!.autoCheckEnabled, betaChannel: fw!.betaChannel, checkTime: fw!.checkTime }) })}
            class="px-3 py-2 rounded-lg bg-[var(--color-accent)] text-white text-sm">Save policy</button>
        </div>
        <p class="text-xs text-[var(--color-text-muted)] border-t border-[var(--color-border)] pt-4">
          To install firmware, use the ASUS web UI directly (Administration → Firmware Upgrade).
        </p>
      </div>
    {:else}
      <div class="text-sm text-[var(--color-text-muted)]">Loading firmware status…</div>
    {/if}
  {/if}

  <!-- WiFi Advanced -->
  {#if subTab === 'wifi-advanced'}
    {#each wifiAdv as band (band.bandIndex)}
      <div class="p-5 rounded-xl bg-[var(--color-surface-800)] border border-[var(--color-border)] space-y-4">
        <div class="flex justify-between items-center">
          <h3 class="text-base font-semibold">{band.band} — Professional</h3>
          <button onclick={() => saveWifiAdv(band.bandIndex)}
            disabled={!wifiAdvDirty[band.bandIndex]}
            class="px-3 py-1.5 rounded-lg bg-[var(--color-accent)] text-white text-sm disabled:opacity-50">Apply</button>
        </div>
        <div class="grid grid-cols-2 gap-3 text-sm">
          <label class="flex items-center gap-2">
            <input type="checkbox" bind:checked={band.radioEnabled} onchange={() => wifiAdvDirty[band.bandIndex] = true} />
            Radio enabled
          </label>
          <label class="flex items-center gap-2">
            <input type="checkbox" bind:checked={band.apIsolate} onchange={() => wifiAdvDirty[band.bandIndex] = true} />
            AP Isolate
          </label>
          <label class="flex items-center gap-2">
            <input type="checkbox" bind:checked={band.scheduleEnabled} onchange={() => wifiAdvDirty[band.bandIndex] = true} />
            Time-based schedule
          </label>
          <label class="flex items-center gap-2">
            <input type="checkbox" bind:checked={band.muMimo} onchange={() => wifiAdvDirty[band.bandIndex] = true} />
            MU-MIMO
          </label>
          <label class="flex flex-col gap-1">
            <span class="text-[var(--color-text-muted)]">TX Power %</span>
            <input type="number" min="1" max="100" bind:value={band.txPower}
              oninput={() => wifiAdvDirty[band.bandIndex] = true}
              class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)]" />
          </label>
          <label class="flex flex-col gap-1">
            <span class="text-[var(--color-text-muted)]">RSSI threshold (dBm)</span>
            <input type="number" bind:value={band.rssiThreshold}
              oninput={() => wifiAdvDirty[band.bandIndex] = true}
              class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)]" />
          </label>
          <label class="flex flex-col gap-1">
            <span class="text-[var(--color-text-muted)]">OFDMA</span>
            <select bind:value={band.ofdma} onchange={() => wifiAdvDirty[band.bandIndex] = true}
              class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)]">
              <option value={0}>Disabled</option>
              <option value={1}>Downlink</option>
              <option value={2}>Uplink</option>
              <option value={3}>DL + UL</option>
            </select>
          </label>
          <label class="flex flex-col gap-1">
            <span class="text-[var(--color-text-muted)]">WMM</span>
            <select bind:value={band.wmm} onchange={() => wifiAdvDirty[band.bandIndex] = true}
              class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)]">
              <option value="on">On</option>
              <option value="off">Off</option>
              <option value="auto">Auto</option>
            </select>
          </label>
        </div>
      </div>
    {/each}
  {/if}

  <!-- MAC Filter -->
  {#if subTab === 'mac-filter'}
    {#each macFilter as f (f.bandIndex)}
      <div class="p-5 rounded-xl bg-[var(--color-surface-800)] border border-[var(--color-border)] space-y-3">
        <div class="flex justify-between items-center">
          <h3 class="text-base font-semibold">{f.band} — MAC Filter</h3>
          <button onclick={() => saveMacFilter(f.bandIndex)}
            class="px-3 py-1.5 rounded-lg bg-[var(--color-accent)] text-white text-sm">Apply</button>
        </div>
        <label class="flex items-center gap-2 text-sm">
          <span class="text-[var(--color-text-muted)] w-16">Mode</span>
          <select bind:value={f.mode}
            class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)]">
            <option value="disabled">Disabled</option>
            <option value="allow">Allow listed only</option>
            <option value="deny">Deny listed</option>
          </select>
        </label>
        <div class="space-y-1">
          {#each f.list as mac}
            <div class="flex justify-between items-center text-sm font-mono px-3 py-1.5 rounded bg-[var(--color-surface-900)]">
              <span>{mac}</span>
              <button onclick={() => removeMac(f.bandIndex, mac)}
                class="text-xs text-[var(--color-text-muted)] hover:text-red-400">Remove</button>
            </div>
          {/each}
        </div>
        <div class="flex gap-2">
          <input type="text" placeholder="AA:BB:CC:DD:EE:FF"
            bind:value={macInputs[f.bandIndex]}
            class="flex-1 px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)] font-mono text-sm" />
          <button onclick={() => addMac(f.bandIndex)}
            class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)] text-sm">Add</button>
        </div>
      </div>
    {/each}
  {/if}

  <!-- Smart Connect -->
  {#if subTab === 'smart-connect'}
    {#if smart}
      <div class="p-5 rounded-xl bg-[var(--color-surface-800)] border border-[var(--color-border)] space-y-4">
        <h3 class="text-base font-semibold">Smart Connect (band steering)</h3>
        <div class="grid grid-cols-3 gap-4 text-sm">
          <label class="flex flex-col gap-1">
            <span class="text-[var(--color-text-muted)]">Window (sec)</span>
            <input type="number" bind:value={smart.windowSeconds} oninput={() => smartDirty = true}
              class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)]" />
          </label>
          <label class="flex flex-col gap-1">
            <span class="text-[var(--color-text-muted)]">Attempt threshold</span>
            <input type="number" bind:value={smart.attempts} oninput={() => smartDirty = true}
              class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)]" />
          </label>
          <label class="flex flex-col gap-1">
            <span class="text-[var(--color-text-muted)]">Dwell (sec)</span>
            <input type="number" bind:value={smart.dwellSeconds} oninput={() => smartDirty = true}
              class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)]" />
          </label>
        </div>
        <p class="text-xs text-[var(--color-text-muted)]">
          Per-band steering policies are vendor blobs and rarely need editing — defaults are fine for most networks.
        </p>
        <div class="flex justify-end">
          <button disabled={!smartDirty} onclick={saveSmart}
            class="px-3 py-2 rounded-lg bg-[var(--color-accent)] text-white text-sm disabled:opacity-50">Apply</button>
        </div>
      </div>
    {:else}
      <div class="text-sm text-[var(--color-text-muted)]">Loading…</div>
    {/if}
  {/if}

  <!-- Switch Control -->
  {#if subTab === 'switch'}
    {#if sw}
      <div class="p-5 rounded-xl bg-[var(--color-surface-800)] border border-[var(--color-border)] space-y-4">
        <div class="flex items-center gap-2 text-sm text-amber-400">
          <AlertTriangle size={16} />
          Most changes here require a router reboot.
        </div>
        <div class="grid grid-cols-2 gap-3 text-sm">
          <label class="flex items-center gap-2">
            <input type="checkbox" bind:checked={sw.jumboFrames} onchange={() => swDirty = true} />
            Jumbo frames
          </label>
          <label class="flex items-center gap-2">
            <input type="checkbox" bind:checked={sw.hwnat} onchange={() => swDirty = true} />
            Hardware NAT
          </label>
          <label class="flex items-center gap-2">
            <input type="checkbox" bind:checked={sw.ctfEnabled} onchange={() => swDirty = true} />
            CTF (Broadcom hardware NAT)
          </label>
          <label class="flex items-center gap-2">
            <input type="checkbox" bind:checked={sw.qcaSfe} onchange={() => swDirty = true} />
            QCA SFE
          </label>
          <label class="flex items-center gap-2">
            <input type="checkbox" bind:checked={sw.lacpEnabled} onchange={() => swDirty = true} />
            LACP / Bonding
          </label>
          <label class="flex flex-col gap-1">
            <span class="text-[var(--color-text-muted)]">2.5G port forced speed</span>
            <select bind:value={sw.aqrLinkSpeed} onchange={() => swDirty = true}
              class="px-3 py-2 rounded-lg bg-[var(--color-surface-900)] border border-[var(--color-border)]">
              <option value={0}>Auto-negotiate</option>
              <option value={1000}>1 Gbps</option>
              <option value={2500}>2.5 Gbps</option>
              <option value={5000}>5 Gbps</option>
              <option value={10000}>10 Gbps</option>
            </select>
          </label>
        </div>
        <div class="flex justify-end">
          <button disabled={!swDirty} onclick={saveSwitch}
            class="px-3 py-2 rounded-lg bg-[var(--color-accent)] text-white text-sm disabled:opacity-50">Apply (reboots router)</button>
        </div>
      </div>
    {:else}
      <div class="text-sm text-[var(--color-text-muted)]">Loading…</div>
    {/if}
  {/if}

  <!-- Backup -->
  {#if subTab === 'backup'}
    <div class="p-5 rounded-xl bg-[var(--color-surface-800)] border border-[var(--color-border)] space-y-4">
      <h3 class="text-base font-semibold">Settings Backup</h3>
      <p class="text-sm text-[var(--color-text-muted)]">
        Download the entire ASUS configuration as a binary CFG file. To restore from a backup, use the ASUS web UI (Administration → Restore/Save/Upload Setting).
      </p>
      <button onclick={downloadBackup}
        class="px-3 py-2 rounded-lg bg-[var(--color-accent)] text-white text-sm flex items-center gap-2">
        <Download size={14} /> Download backup
      </button>
      <div class="border-t border-[var(--color-border)] pt-4">
        <h4 class="text-sm font-semibold mb-2 text-red-400">Danger zone</h4>
        <button onclick={factoryReset}
          class="px-3 py-2 rounded-lg bg-red-600 text-white text-sm flex items-center gap-2">
          <AlertTriangle size={14} /> Factory reset
        </button>
      </div>
    </div>
  {/if}
</div>
