/** REST API client for the v2 server */

const BASE = import.meta.env.DEV ? 'http://192.168.50.1:3001' : '';

export async function api<T = unknown>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...init?.headers }
  });
  if (res.status === 401) {
    // Session expired — force reload to show login page
    window.location.reload();
    throw new Error('Session expired');
  }
  if (!res.ok) throw new Error(`API ${res.status}: ${res.statusText}`);
  return res.json();
}
