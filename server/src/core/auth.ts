/**
 * Simple session-based authentication.
 * Uses OpenWrt's rpcd session system under the hood for credential validation.
 */

import { randomBytes } from 'node:crypto';
import { isPeerRequest, signSession, verifySession } from './cluster.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { UbusClient } from './ubus.js';

const revoked = new Map<string, number>();
const SESSION_TTL = 24 * 60 * 60 * 1000; // 24 hours

/** Validate credentials against OpenWrt's rpcd */
async function validateCredentials(username: string, password: string, ubus: UbusClient): Promise<boolean> {
  try {
    // Try ubus session login via CLI
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const exec = promisify(execFile);
    const { stdout } = await exec('ubus', ['call', 'session', 'login', JSON.stringify({ username, password })], { timeout: 5000 });
    const result = JSON.parse(String(stdout));
    return !!result.ubus_rpc_session;
  } catch {
    // rpcd rejected the login, or ubus is missing. Passwordless login is dev-only.
    return process.env.LAUBTER_DEV === '1' && username === 'root' && password === '';
  }
}

/** Create a session token: signed, so either cluster node accepts it */
function createSession(username: string): string {
  const body = Buffer.from(JSON.stringify({ u: username, c: Date.now(), n: randomBytes(8).toString('hex') })).toString('hex');
  return body + signSession(body);
}

/** Validate a session token */
export function validateSession(token: string): string | null {
  if (token.length <= 64 || revoked.has(token)) return null;
  const body = token.slice(0, -64);
  if (!verifySession(body, token.slice(-64))) return null;
  try {
    const { u, c } = JSON.parse(Buffer.from(body, 'hex').toString());
    return typeof u === 'string' && Date.now() - c <= SESSION_TTL ? u : null;
  } catch { return null; }
}

/** Sign out on this node. The browser's cookie is cleared, which ends it everywhere in practice. */
export function destroySession(token: string): void {
  const now = Date.now();
  for (const [k, t] of revoked) if (now - t > SESSION_TTL) revoked.delete(k);
  if (validateSession(token)) revoked.set(token, now);
}

/** Extract session token from request (cookie or header) */
export function getSessionToken(req: IncomingMessage): string {
  // Check Authorization header
  const auth = req.headers.authorization;
  if (auth?.startsWith('Bearer ')) return auth.slice(7);
  // Check cookie
  const cookies = req.headers.cookie ?? '';
  const match = cookies.match(/laubter_session=([a-f0-9]+)/);
  return match?.[1] ?? '';
}

/** Auth middleware — returns true if authenticated, false if rejected */
export function isAuthenticated(req: IncomingMessage): boolean {
  // Resolve the path exactly as the router and static server do (new URL().pathname),
  // so normalization tricks like "/x/../api/..." or "/./api/..." — which do NOT
  // literally start with "/api/" but DO match an API route once normalized —
  // cannot slip past this gate unauthenticated.
  let url: string;
  try {
    url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`).pathname;
  } catch {
    return false;
  }
  // Public paths
  if (url === '/api/auth/login') return true;
  if (!url.startsWith('/api/')) return true; // static files don't need auth
  if (url === '/api/auth/status') return true;

  if (url === '/api/cluster/node' && isPeerRequest(req.method ?? 'GET', url, req.headers)) return true;

  const token = getSessionToken(req);
  return validateSession(token) !== null;
}

/** Auth route handlers */
export function authRoutes(ubus: UbusClient) {
  return [
    {
      method: 'POST' as const,
      path: '/api/auth/login',
      handler: async (req: IncomingMessage, res: ServerResponse) => {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
        const { username, password } = JSON.parse(Buffer.concat(chunks).toString());

        if (await validateCredentials(username, password, ubus)) {
          const token = createSession(username);
          res.setHeader('Set-Cookie', `laubter_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_TTL / 1000}`);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ status: 'ok', username }));
        } else {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid credentials' }));
        }
      }
    },
    {
      method: 'POST' as const,
      path: '/api/auth/logout',
      handler: async (req: IncomingMessage, res: ServerResponse) => {
        const token = getSessionToken(req);
        destroySession(token);
        res.setHeader('Set-Cookie', 'laubter_session=; Path=/; HttpOnly; Max-Age=0');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok' }));
      }
    },
    {
      method: 'GET' as const,
      path: '/api/auth/status',
      handler: async (req: IncomingMessage, res: ServerResponse) => {
        const token = getSessionToken(req);
        const username = validateSession(token);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ authenticated: !!username, username }));
      }
    }
  ];
}
