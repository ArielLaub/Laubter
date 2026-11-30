/** Cluster status — polled over the authenticated REST API */
import { readable } from 'svelte/store';

export interface ClusterNode {
  name: string; ip: string; reachable: boolean; holdsVip: boolean; lastSeen?: number | null;
  keepalived?: boolean; priority?: number | null; wanOk?: boolean; wanIp?: string | null;
  lanLink?: boolean; wanLink?: boolean; dhcp?: boolean; dns?: boolean; release?: string;
  uptime?: number; load?: number[]; cpu?: number | null; memPercent?: number | null; temp?: number | null;
  rxRate?: number | null; txRate?: number | null; conns?: number | null;
  reservations?: { count: number; hash: string }; events?: { at: string; role: string }[];
  sync?: { at: number; text: string } | null;
}
export interface ClusterStatus {
  configured: boolean; vip: string; servedBy: string; state: 'healthy' | 'degraded' | 'critical';
  issues: { level: 'critical' | 'warning'; text: string }[]; nodes: ClusterNode[];
}
/** status: last good answer; stale: the gateway did not answer the latest poll */
export const cluster = readable<{ status: ClusterStatus | null; stale: boolean }>({ status: null, stale: false }, set => {
  let last: ClusterStatus | null = null;
  const poll = async () => {
    try {
      const res = await fetch('/api/cluster', { credentials: 'include', signal: AbortSignal.timeout(4000) });
      if (!res.ok) throw new Error(String(res.status));
      last = await res.json(); set({ status: last, stale: false });
    } catch { set({ status: last, stale: true }); }
  };
  void poll();
  const t = setInterval(poll, 5000);
  return () => clearInterval(t);
});

export const stateColor = (s: string) => s === 'healthy' ? 'var(--color-success)' : s === 'degraded' ? 'var(--color-warning)' : 'var(--color-danger)';
