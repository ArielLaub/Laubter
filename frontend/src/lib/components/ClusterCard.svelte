<script lang="ts">
  import { cluster, stateColor } from '#lib/stores/cluster.ts';
  const c = $derived($cluster.status);
</script>

{#if c?.configured}
  <a href="/cluster" class="card card-hover block p-4">
    <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
      <span class="flex items-center gap-2 text-sm font-semibold text-[var(--color-text-primary)]">
        <span class="w-2 h-2 rounded-full" style="background:{$cluster.stale ? 'var(--color-text-muted)' : stateColor(c.state)}"></span>
        Gateway {c.vip}
      </span>
      {#each c.nodes as n (n.ip)}
        <span class="text-xs text-[var(--color-text-secondary)]">
          {n.name} <span class="text-[var(--color-text-muted)]">{!n.reachable ? 'unreachable' : n.holdsVip ? 'active' : 'standby'}</span>
        </span>
      {/each}
      <span class="text-xs text-[var(--color-text-muted)] ml-auto">
        {$cluster.stale ? 'No answer, retrying' : c.issues.length ? c.issues[0].text : 'Failover ready'}
      </span>
    </div>
  </a>
{/if}
