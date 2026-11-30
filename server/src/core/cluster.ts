/**
 * Cluster core — shared secret, request signing and "who holds the VIP".
 *
 * Config: uci laubter.cluster.{vip,peer}. Secret: /etc/laubter_cluster_secret (0600),
 * identical on both nodes. Without it Laubter behaves as a single node.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';

const SECRET_FILE = process.env.CLUSTER_SECRET_FILE ?? '/etc/laubter_cluster_secret';
const MAX_SKEW_MS = 5 * 60_000;

function loadSecret(): string {
  try { return readFileSync(SECRET_FILE, 'utf-8').trim(); } catch { return ''; }
}
export const clusterSecret = loadSecret();
// Sessions stay per-process on a single node
const sessionKey = clusterSecret || randomBytes(32).toString('hex');

let vip = '';
export function setVip(ip: string): void { vip = ip; }

export function localAddresses(): string[] {
  return Object.values(networkInterfaces()).flat()
    .filter(a => a && a.family === 'IPv4' && !a.internal).map(a => a!.address);
}
export function holdsVip(): boolean { return !!vip && localAddresses().includes(vip); }

/** Single-owner jobs (DDNS, MQTT) run only here. Always true on a single node. */
export function isActive(): boolean { return !vip || holdsVip(); }

function mac(key: string, text: string): string {
  return createHmac('sha256', key).update(text).digest('hex');
}
function same(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
export function signSession(text: string): string { return mac(sessionKey, `session:${text}`); }
export function verifySession(text: string, sig: string): boolean { return same(signSession(text), sig); }

/** Headers for a node-to-node request */
export function peerHeaders(method: string, path: string): Record<string, string> {
  const ts = String(Date.now());
  return { 'x-laubter-ts': ts, 'x-laubter-sig': mac(clusterSecret, `peer:${method} ${path} ${ts}`) };
}
export function isPeerRequest(method: string, path: string, headers: Record<string, unknown>): boolean {
  const ts = String(headers['x-laubter-ts'] ?? ''), sig = String(headers['x-laubter-sig'] ?? '');
  if (!clusterSecret || !/^\d+$/.test(ts) || Math.abs(Date.now() - Number(ts)) > MAX_SKEW_MS) return false;
  return same(mac(clusterSecret, `peer:${method} ${path} ${ts}`), sig);
}
