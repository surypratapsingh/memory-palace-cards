/**
 * Pull, merge and push the save to Supabase `mp_progress` via REST.
 * The local save is the source of truth: a failed network call never touches it.
 * Every sync = GET cloud row, merge, hand the merge to the app, upsert. Debounced after each local save;
 * transient failures retry with backoff.
 */
import { CLOUD, type CloudConfig } from './config.ts';
import { authHeaders, cloudEnabled, getAccessToken, type Store } from './auth.ts';
import { mergeSaves } from './merge.ts';
import type { SaveData } from '../types.ts';

export const STATE_KEY = 'memory-palace/cloud.state';
export const TABLE = 'mp_progress';
export const MAX_SAVE_BYTES = 200 * 1024; // keep in step with the SQL check
export const DEBOUNCE_MS = 3000;
export const RETRY_MS = [10_000, 30_000, 120_000, 300_000];

export type SyncResult = { ok: true; save: SaveData; changed: boolean } | { ok: false; reason: string };

export interface SyncDeps {
  cfg?: CloudConfig;
  fetchFn?: (url: string, init?: RequestInit) => Promise<Response>;
  storage?: Store;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
  onStatus?: (s: string) => void;
  /** Current local save (the app's in-memory copy). */
  getLocal: () => SaveData;
  /** Called with the merged save when it differs from local. */
  setLocal: (merged: SaveData) => void;
}

export function createSync(d: SyncDeps) {
  const cfg = d.cfg ?? CLOUD;
  const fetchFn = d.fetchFn ?? ((u, i) => fetch(u, i));
  const storage = d.storage ?? localStorage;
  const now = d.now ?? Date.now;
  const setTimer = d.setTimer ?? ((f, ms) => setTimeout(f, ms));
  const clearTimer = d.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
  let timer: unknown = null;
  let fails = 0;
  let running: Promise<SyncResult> | null = null;
  let again = false;
  const url = () => String(cfg.url).replace(/\/+$/, '');
  const readState = (): { localTime?: number; dirty?: boolean; lastSync?: number } => {
    try { return JSON.parse(storage.getItem(STATE_KEY) || '{}') || {}; } catch { return {}; }
  };
  const writeState = (p: object) => { try { storage.setItem(STATE_KEY, JSON.stringify({ ...readState(), ...p })); } catch { /* ui only */ } };
  const status = (s: string) => { try { d.onStatus?.(s); } catch { /* ui only */ } };

  async function run(): Promise<SyncResult> {
    if (!cloudEnabled(cfg)) return { ok: false, reason: 'off' };
    const auth = await getAccessToken({ cfg, fetchFn, storage, now });
    if (!auth) return { ok: false, reason: 'signed-out' };
    const h = authHeaders(cfg, auth.token);
    try {
      const g = await fetchFn(`${url()}/rest/v1/${TABLE}?select=save,updated_at&user_id=eq.${encodeURIComponent(auth.userId)}`, { headers: h });
      if (!g.ok) return { ok: false, reason: 'http-' + g.status };
      const rows = await g.json();
      const row = Array.isArray(rows) ? rows[0] : null;
      const local = d.getLocal();
      const merged = row?.save ? mergeSaves(local, row.save, readState().localTime || 0, Date.parse(row.updated_at) || 0) : local;
      const changed = JSON.stringify(merged) !== JSON.stringify(local);
      if (changed) d.setLocal(merged);
      if (JSON.stringify(merged).length > MAX_SAVE_BYTES) return { ok: false, reason: 'too-big' };
      const p = await fetchFn(`${url()}/rest/v1/${TABLE}?on_conflict=user_id`, {
        method: 'POST',
        headers: { ...h, Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({ user_id: auth.userId, save: merged }),
      });
      if (!p.ok) return { ok: false, reason: 'http-' + p.status };
      writeState({ dirty: false, lastSync: now() });
      return { ok: true, save: merged, changed };
    } catch { return { ok: false, reason: 'offline' }; }
  }

  /** Sync once now. Concurrent calls share one run. Schedules a retry on a transient failure. */
  function syncNow(): Promise<SyncResult> {
    if (running) return running;
    if (timer) { clearTimer(timer); timer = null; }
    status('syncing');
    running = run().then((r) => {
      running = null;
      if (r.ok) {
        fails = 0;
        status('ok');
        if (again) { again = false; onLocalChange(); }
      } else {
        status(r.reason);
        if (r.reason === 'offline' || /^http-(5|429)/.test(r.reason)) {
          timer = setTimer(() => { void syncNow(); }, RETRY_MS[Math.min(fails, RETRY_MS.length - 1)]);
          fails++;
        }
      }
      return r;
    });
    return running;
  }

  /** Call after each local save. Marks dirty and debounces a sync. */
  function onLocalChange(): void {
    if (!cloudEnabled(cfg)) return;
    writeState({ localTime: now(), dirty: true });
    if (running) { again = true; return; }
    if (timer) clearTimer(timer);
    timer = setTimer(() => { void syncNow(); }, DEBOUNCE_MS);
  }

  function stop(): void { if (timer) clearTimer(timer); timer = null; again = false; }
  return { syncNow, onLocalChange, stop, isDirty: () => Boolean(readState().dirty), readState };
}
