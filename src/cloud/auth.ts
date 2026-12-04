/** Supabase email magic-link auth over plain fetch (no SDK). Tokens are never logged. */
import { CLOUD, type CloudConfig } from './config.ts';

export const SESSION_KEY = 'memory-palace/cloud.session';

export type Store = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface Session {
  access_token: string;
  refresh_token: string;
  /** Unix seconds. */
  expires_at: number;
  user_id: string;
  email: string;
}

export const cloudEnabled = (cfg: CloudConfig | null | undefined = CLOUD): boolean => Boolean(cfg && cfg.url && cfg.anonKey);

const base = (cfg: CloudConfig) => String(cfg.url).replace(/\/+$/, '');
const headers = (cfg: CloudConfig, token?: string) => ({
  apikey: cfg.anonKey,
  Authorization: `Bearer ${token || cfg.anonKey}`,
  'Content-Type': 'application/json',
});
export const authHeaders = headers;

export type AuthHash = { error: string } | { access_token: string; refresh_token: string; expires_in: number; expires_at: number | null };

/** Parse "#access_token=..&refresh_token=.." from a Supabase redirect. Null for anything else. */
export function parseAuthHash(hash: string): AuthHash | null {
  const h = String(hash || '');
  if (!/^#(access_token|error)=/.test(h)) return null;
  const p = new URLSearchParams(h.slice(1));
  if (p.get('error')) return { error: p.get('error_description') || p.get('error') || 'error' };
  const access_token = p.get('access_token');
  const refresh_token = p.get('refresh_token');
  if (!access_token || !refresh_token) return null;
  return { access_token, refresh_token, expires_in: Number(p.get('expires_in')) || 3600, expires_at: Number(p.get('expires_at')) || null };
}

export function loadSession(storage: Store = localStorage): Session | null {
  try {
    const s = JSON.parse(storage.getItem(SESSION_KEY) || 'null');
    return s && s.access_token && s.refresh_token && s.user_id ? s : null;
  } catch { return null; }
}
const saveSession = (s: Session, storage: Store) => storage.setItem(SESSION_KEY, JSON.stringify(s));
export const clearSession = (storage: Store = localStorage): void => {
  try { storage.removeItem(SESSION_KEY); } catch { /* nothing to clear */ }
};

/** "student@example.com" becomes "st***@example.com". */
export function maskEmail(email: string): string {
  const [u = '', d = ''] = String(email || '').split('@');
  return `${u.slice(0, 2)}***@${d}`;
}

/** Ask Supabase to mail a magic link. */
export async function sendMagicLink(
  email: string,
  { cfg = CLOUD, fetchFn = (u, i) => fetch(u, i), redirectTo }: { cfg?: CloudConfig; fetchFn?: Fetch; redirectTo?: string } = {},
): Promise<{ ok: boolean; error?: string }> {
  if (!cloudEnabled(cfg)) return { ok: false, error: 'off' };
  const em = String(email || '').trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) return { ok: false, error: 'bad-email' };
  const q = redirectTo ? `?redirect_to=${encodeURIComponent(redirectTo)}` : '';
  try {
    const r = await fetchFn(`${base(cfg)}/auth/v1/otp${q}`, {
      method: 'POST', headers: headers(cfg), body: JSON.stringify({ email: em, create_user: true }),
    });
    return r.ok ? { ok: true } : { ok: false, error: 'http-' + r.status };
  } catch { return { ok: false, error: 'offline' }; }
}

/**
 * Turn redirect tokens into a stored session. The URL is cleaned before any await, then the user
 * is verified server-side via /auth/v1/user. Call once at startup.
 */
export async function captureAuthRedirect({
  cfg = CLOUD, fetchFn = (u, i) => fetch(u, i), storage = localStorage, loc = globalThis.location,
  hist = globalThis.history, now = Date.now,
}: {
  cfg?: CloudConfig; fetchFn?: Fetch; storage?: Store; now?: () => number;
  loc?: Pick<Location, 'hash' | 'pathname' | 'search'> | undefined; hist?: Pick<History, 'replaceState'> | undefined;
} = {}): Promise<{ ok: boolean; error?: string }> {
  if (!loc) return { ok: false };
  const t = parseAuthHash(loc.hash);
  if (!t) return { ok: false };
  hist?.replaceState?.(null, '', loc.pathname + loc.search); // tokens out of the address bar first
  if ('error' in t) return { ok: false, error: t.error };
  if (!cloudEnabled(cfg)) return { ok: false, error: 'off' };
  try {
    const r = await fetchFn(`${base(cfg)}/auth/v1/user`, { headers: headers(cfg, t.access_token) });
    if (!r.ok) return { ok: false, error: 'http-' + r.status };
    const u = await r.json();
    if (!u?.id) return { ok: false, error: 'no-user' };
    saveSession({
      access_token: t.access_token,
      refresh_token: t.refresh_token,
      expires_at: t.expires_at || Math.floor(now() / 1000) + t.expires_in,
      user_id: u.id,
      email: u.email || '',
    }, storage);
    return { ok: true };
  } catch { return { ok: false, error: 'offline' }; }
}

/** Valid access token, refreshed when under 60 s are left. A rejected refresh token signs out; a network failure keeps the session. */
export async function getAccessToken({
  cfg = CLOUD, fetchFn = (u, i) => fetch(u, i), storage = localStorage, now = Date.now,
}: { cfg?: CloudConfig; fetchFn?: Fetch; storage?: Store; now?: () => number } = {}): Promise<{ token: string; userId: string } | null> {
  const s = loadSession(storage);
  if (!s || !cloudEnabled(cfg)) return null;
  if (s.expires_at - now() / 1000 > 60) return { token: s.access_token, userId: s.user_id };
  try {
    const r = await fetchFn(`${base(cfg)}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST', headers: headers(cfg), body: JSON.stringify({ refresh_token: s.refresh_token }),
    });
    if (r.status === 400 || r.status === 401) { clearSession(storage); return null; }
    if (!r.ok) return null;
    const j = await r.json();
    if (!j.access_token) return null;
    const next: Session = {
      ...s,
      access_token: j.access_token,
      refresh_token: j.refresh_token || s.refresh_token,
      expires_at: j.expires_at || Math.floor(now() / 1000) + (j.expires_in || 3600),
    };
    saveSession(next, storage);
    return { token: next.access_token, userId: next.user_id };
  } catch { return null; }
}

/** Best-effort server logout; always clears the local session. */
export async function signOut({
  cfg = CLOUD, fetchFn = (u, i) => fetch(u, i), storage = localStorage,
}: { cfg?: CloudConfig; fetchFn?: Fetch; storage?: Store } = {}): Promise<void> {
  const s = loadSession(storage);
  clearSession(storage);
  if (s && cloudEnabled(cfg)) {
    try { await fetchFn(`${base(cfg)}/auth/v1/logout`, { method: 'POST', headers: headers(cfg, s.access_token) }); } catch { /* offline ok */ }
  }
}
