<script lang="ts">
  import { cluster, stateColor, type ClusterNode } from '#lib/stores/cluster.ts';
  import { TriangleAlert, CircleX } from '@lucide/svelte';

  const c = $derived($cluster.status);
  const title = { healthy: 'Healthy, failover ready', degraded: 'Working, with warnings', critical: 'Needs attention' };

  const dur = (s?: number) => s === undefined ? '–' : s >= 86400 ? `${Math.floor(s / 86400)}d ${Math.floor(s % 86400 / 3600)}h` : s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor(s % 3600 / 60)}m` : `${Math.floor(s / 60)}m`;
  const mbps = (b?: number | null) => b === null || b === undefined ? '–' : `${(b * 8 / 1e6).toFixed(1)} Mbps`;
  const num = (v: number | null | undefined, unit = '') => v === null || v === undefined ? '–' : `${Math.round(v)}${unit}`;

  function checks(n: ClusterNode): { label: string; good: boolean; text: string }[] {
    return [
      { label: 'Keepalived', good: !!n.keepalived, text: n.keepalived ? 'Running' : 'Stopped' },
      { label: 'ISP', good: !!n.wanOk, text: !n.wanLink ? 'Cable disconnected' : n.wanOk ? 'Answers' : 'No answer' },
      { label: 'LAN link', good: !!n.lanLink, text: n.lanLink ? 'Up' : 'Down' },
      { label: 'DNS', good: !!n.dns, text: n.dns ? 'Answers' : 'No answer' },
      { label: 'DHCP', good: n.dhcp === n.holdsVip, text: n.dhcp ? 'Serving' : n.holdsVip ? 'Stopped' : 'Off (standby)' },
    ];
  }
  function metrics(n: ClusterNode): [string, string][] {
    return [
      ['CPU', num(n.cpu, '%')], ['Memory', num(n.memPercent, '%')], ['Temperature', num(n.temp, '°C')], ['Uptime', dur(n.uptime)],
      ['WAN down', mbps(n.rxRate)], ['WAN up', mbps(n.txRate)], ['Connections', num(n.conns)], ['Reservations', num(n.reservations?.count)],
      ['Priority', num(n.priority)], ['WAN address', n.wanIp ?? '–'], ['OpenWrt', n.release || '–'],
      ...(n.sync ? [['Settings sync', `${n.sync.text === 'ok' ? 'OK' : n.sync.text.startsWith('ok') ? 'OK, without AdGuard' : 'Failed'} ${new Date(n.sync.at).toLocaleTimeString()}`] as [string, string]] : []),
    ];
  }
</script>

<svelte:head><title>Cluster – Laubter</title></svelte:head>

<div class="page-enter">
  <h1 class="text-xl font-semibold text-[var(--color-text-primary)] mb-4">Cluster</h1>

  {#if !c}
    <div class="card p-6 text-sm text-[var(--color-text-muted)]">{$cluster.stale ? 'No answer, retrying…' : 'Loading…'}</div>
  {:else if !c.configured}
    <div class="card p-6 text-sm text-[var(--color-text-muted)]">This router is not part of a cluster.</div>
  {:else}
    <div class="card p-5 mb-4">
      <div class="flex flex-wrap items-center gap-3">
        <span class="w-3 h-3 rounded-full" style="background:{$cluster.stale ? 'var(--color-text-muted)' : stateColor(c.state)}"></span>
        <span class="text-lg font-semibold text-[var(--color-text-primary)]">{$cluster.stale ? 'No answer, retrying…' : title[c.state]}</span>
        <span class="text-xs text-[var(--color-text-muted)] ml-auto">Gateway {c.vip}, page served by {c.servedBy}</span>
      </div>
      {#if c.issues.length}
        <ul class="mt-4 space-y-2">
          {#each c.issues as i}
            <li class="flex items-start gap-2 text-sm text-[var(--color-text-secondary)]">
              {#if i.level === 'critical'}<CircleX size={16} class="text-[var(--color-danger)] mt-0.5 flex-shrink-0" />{:else}<TriangleAlert size={16} class="text-[var(--color-warning)] mt-0.5 flex-shrink-0" />{/if}
              {i.text}
            </li>
          {/each}
        </ul>
      {/if}
    </div>

    <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
      {#each c.nodes as n (n.ip)}
        <div class="card p-5" class:opacity-60={!n.reachable}>
          <div class="flex items-center gap-3 mb-4">
            <div>
              <div class="text-base font-semibold text-[var(--color-text-primary)]">{n.name}</div>
              <a class="text-xs text-[var(--color-text-muted)] hover:underline" href="http://{n.ip}:3001/cluster">{n.ip}</a>
            </div>
            <span class="ml-auto px-3 py-1 rounded-full text-xs font-medium"
              style={!n.reachable ? 'background:var(--color-danger);color:#fff' : n.holdsVip ? 'background:var(--color-accent);color:#fff' : 'background:var(--color-surface-600);color:var(--color-text-secondary)'}>
              {!n.reachable ? 'Unreachable' : n.holdsVip ? 'Active' : 'Standby'}
            </span>
          </div>

          {#if !n.reachable}
            <p class="text-sm text-[var(--color-text-muted)]">{n.lastSeen ? `Last seen ${new Date(n.lastSeen).toLocaleTimeString()}` : 'Not seen since this page’s router started'}</p>
          {:else}
            <div class="space-y-2 mb-4">
              {#each checks(n) as k}
                <div class="flex items-center gap-2 text-sm">
                  <span class="w-2 h-2 rounded-full" style="background:{k.good ? 'var(--color-success)' : 'var(--color-danger)'}"></span>
                  <span class="text-[var(--color-text-secondary)]">{k.label}</span>
                  <span class="ml-auto text-[var(--color-text-muted)]">{k.text}</span>
                </div>
              {/each}
            </div>
            <div class="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-4 border-t border-[var(--color-border)]">
              {#each metrics(n) as [label, value]}
                <div>
                  <div class="text-[11px] text-[var(--color-text-muted)]">{label}</div>
                  <div class="text-sm text-[var(--color-text-primary)]">{value}</div>
                </div>
              {/each}
            </div>
            {#if n.events?.length}
              <div class="pt-4 mt-4 border-t border-[var(--color-border)]">
                <div class="text-[11px] text-[var(--color-text-muted)] mb-2">Recent role changes (since last boot)</div>
                {#each n.events.slice(0, 5) as e}
                  <div class="flex text-xs text-[var(--color-text-secondary)]"><span>{e.role === 'master' ? 'Became active' : 'Went to standby'}</span><span class="ml-auto text-[var(--color-text-muted)]">{new Date(e.at).toLocaleString()}</span></div>
                {/each}
              </div>
            {/if}
          {/if}
        </div>
      {/each}
    </div>
  {/if}
</div>
