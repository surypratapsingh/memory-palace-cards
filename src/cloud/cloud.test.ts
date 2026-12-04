import assert from 'node:assert/strict';
import test from 'node:test';
import { emptySave } from '../store.ts';
import { captureAuthRedirect, cloudEnabled, getAccessToken, loadSession, maskEmail, parseAuthHash, SESSION_KEY, sendMagicLink } from './auth.ts';
import { mergeSaves } from './merge.ts';
import { createSync, DEBOUNCE_MS, RETRY_MS, STATE_KEY } from './sync.ts';

const cfg = { url: 'https://example.supabase.co/', anonKey: 'anon-test' };
const mem = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};
const res = (status: number, body: unknown = {}) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;
const session = (over = {}) => ({ access_token: 'at', refresh_token: 'rt', expires_at: 10_000, user_id: 'u1', email: 'student@example.com', ...over });

test('cloud is off when config is empty', async () => {
  assert.equal(cloudEnabled({ url: '', anonKey: '' }), false);
  assert.equal(cloudEnabled({ url: 'https://x.co', anonKey: '' }), false);
  let calls = 0;
  const f = async () => { calls++; return res(200); };
  assert.deepEqual(await sendMagicLink('student@example.com', { cfg: { url: '', anonKey: '' }, fetchFn: f }), { ok: false, error: 'off' });
  const sync = createSync({ cfg: { url: '', anonKey: '' }, fetchFn: f, storage: mem(), getLocal: emptySave, setLocal() {}, setTimer: () => { calls++; return 1; } });
  sync.onLocalChange();
  assert.deepEqual(await sync.syncNow(), { ok: false, reason: 'off' });
  assert.equal(calls, 0);
});

test('parseAuthHash reads tokens and ignores other hashes', () => {
  assert.deepEqual(parseAuthHash('#access_token=a&refresh_token=r&expires_in=100&expires_at=500'), { access_token: 'a', refresh_token: 'r', expires_in: 100, expires_at: 500 });
  assert.equal(parseAuthHash('#/settings'), null);
  assert.equal(parseAuthHash(''), null);
  assert.equal(parseAuthHash('#access_token=a'), null);
  assert.deepEqual(parseAuthHash('#error=access_denied&error_description=Link+expired'), { error: 'Link expired' });
});

test('captureAuthRedirect cleans the URL before any await and verifies the user', async () => {
  const store = mem();
  const order: string[] = [];
  const loc = { hash: '#access_token=at1&refresh_token=rt1&expires_in=3600', pathname: '/app/', search: '?a=1' };
  const hist = { replaceState: (_s: unknown, _t: string, u: string) => { order.push('clean:' + u); } };
  const f = async (u: string, init?: RequestInit) => {
    order.push('fetch:' + u);
    assert.equal((init?.headers as Record<string, string>).Authorization, 'Bearer at1');
    return res(200, { id: 'u1', email: 'student@example.com' });
  };
  const r = await captureAuthRedirect({ cfg, fetchFn: f, storage: store, loc, hist, now: () => 1_000_000 });
  assert.equal(r.ok, true);
  assert.deepEqual(order, ['clean:/app/?a=1', 'fetch:https://example.supabase.co/auth/v1/user']);
  const s = loadSession(store)!;
  assert.equal(s.user_id, 'u1');
  assert.equal(s.expires_at, 1000 + 3600);
});

test('captureAuthRedirect stores nothing when the server rejects the token', async () => {
  const store = mem();
  const loc = { hash: '#access_token=bad&refresh_token=r', pathname: '/', search: '' };
  const r = await captureAuthRedirect({ cfg, fetchFn: async () => res(401), storage: store, loc, hist: { replaceState() {} } });
  assert.equal(r.ok, false);
  assert.equal(store.getItem(SESSION_KEY), null);
});

test('getAccessToken refreshes near expiry, signs out on rejected refresh, keeps session offline', async () => {
  const store = mem();
  store.setItem(SESSION_KEY, JSON.stringify(session({ expires_at: 1030 })));
  const ok = await getAccessToken({ cfg, storage: store, now: () => 1_000_000, fetchFn: async () => res(200, { access_token: 'at2', refresh_token: 'rt2', expires_in: 3600 }) });
  assert.equal(ok?.token, 'at2');
  assert.equal(loadSession(store)?.refresh_token, 'rt2');
  store.setItem(SESSION_KEY, JSON.stringify(session({ expires_at: 1030 })));
  assert.equal(await getAccessToken({ cfg, storage: store, now: () => 1_000_000, fetchFn: async () => { throw new Error('net'); } }), null);
  assert.ok(loadSession(store));
  assert.equal(await getAccessToken({ cfg, storage: store, now: () => 1_000_000, fetchFn: async () => res(400) }), null);
  assert.equal(loadSession(store), null);
});

test('maskEmail hides most of the name', () => {
  assert.equal(maskEmail('student@example.com'), 'st***@example.com');
});

test('merge never lowers local progress', () => {
  const l = emptySave();
  const r = emptySave();
  const st = (reps: number, last: string) => ({ reps, last_review: last, due: last }) as never;
  l.srs = { AS: st(5, '2026-01-02'), KH: st(1, '2026-01-01') };
  r.srs = { AS: st(2, '2026-02-01'), QD: st(3, '2026-01-01') };
  l.drills = [{ at: '2026-01-01', seed: 'a' } as never];
  r.drills = [{ at: '2026-01-01', seed: 'a' } as never, { at: '2026-01-03', seed: 'b' } as never];
  l.locusStats = { 0: { tries: 9, misses: 1 } };
  r.locusStats = { 0: { tries: 4, misses: 4 }, 1: { tries: 2, misses: 0 } };
  l.streak = { lastDay: '2026-03-01', count: 4, freezes: 1 };
  r.streak = { lastDay: '2026-03-05', count: 2, freezes: 2 };
  l.images = { AS: 'mine' };
  r.images = { AS: 'theirs', KH: 'king' };
  l.settings.sound = true;
  r.settings.sound = false;
  const m = mergeSaves(l, r, 200, 100);
  assert.equal((m.srs.AS as { reps: number }).reps, 5);
  assert.ok(m.srs.KH && m.srs.QD);
  assert.equal(m.drills.length, 2);
  assert.equal(m.locusStats[0].tries, 9);
  assert.equal(m.locusStats[1].tries, 2);
  assert.deepEqual(m.streak, { lastDay: '2026-03-05', count: 2, freezes: 2 });
  assert.deepEqual(m.images, { AS: 'mine', KH: 'king' });
  assert.equal(m.settings.sound, true); // local is newer
  assert.equal(mergeSaves(l, r, 100, 200).settings.sound, false);
  assert.deepEqual(mergeSaves(l, r, 1, 2), mergeSaves(l, r, 1, 2));
});

test('merge tolerates junk remote and empty local', () => {
  const l = emptySave();
  l.drills = [{ at: 'x', seed: 's' } as never];
  assert.equal(mergeSaves(l, null).drills.length, 1);
  assert.equal(mergeSaves(l, 'junk' as never).version, 1);
  assert.equal(mergeSaves({}, { srs: { AS: { reps: 1 } } }).srs.AS?.reps, 1);
});

function harness(over: { fetchFn?: (u: string, i?: RequestInit) => Promise<Response> } = {}) {
  const store = mem();
  store.setItem(SESSION_KEY, JSON.stringify(session({ expires_at: 9_999_999_999 })));
  const timers: { fn: () => void; ms: number; id: number }[] = [];
  let id = 0;
  let local = emptySave();
  const calls: { url: string; method: string; body?: string }[] = [];
  const fetchFn = over.fetchFn ?? (async (u: string, i?: RequestInit) => {
    calls.push({ url: u, method: i?.method ?? 'GET', body: i?.body as string | undefined });
    return u.includes('select=') ? res(200, []) : res(201);
  });
  const sync = createSync({
    cfg, fetchFn, storage: store, now: () => 5000,
    getLocal: () => local, setLocal: (m) => { local = m; },
    setTimer: (fn, ms) => { timers.push({ fn, ms, id: ++id }); return id; },
    clearTimer: (t) => { const i = timers.findIndex((x) => x.id === t); if (i >= 0) timers.splice(i, 1); },
  });
  return { sync, store, timers, calls };
}

test('debounce: many local changes make one timer, one sync', async () => {
  const h = harness();
  h.sync.onLocalChange(); h.sync.onLocalChange(); h.sync.onLocalChange();
  assert.equal(h.timers.length, 1);
  assert.equal(h.timers[0].ms, DEBOUNCE_MS);
  assert.equal(h.sync.isDirty(), true);
  h.timers[0].fn();
  await new Promise((r) => setImmediate(r));
  assert.equal(h.calls.length, 2); // one GET, one POST
  assert.equal(h.sync.isDirty(), false);
  assert.match(h.calls[0].url, /\/rest\/v1\/mp_progress\?select=save,updated_at&user_id=eq\.u1$/);
  assert.match(h.calls[1].url, /\/rest\/v1\/mp_progress\?on_conflict=user_id$/);
});

test('offline sync keeps local data, stays dirty and retries with backoff', async () => {
  let fail = true;
  const h = harness({ fetchFn: async (u) => { if (fail) throw new Error('net'); return u.includes('select=') ? res(200, []) : res(201); } });
  h.sync.onLocalChange();
  h.timers.shift()!.fn();
  assert.equal((await h.sync.syncNow()).ok, false);
  assert.equal(h.sync.isDirty(), true);
  assert.equal(h.timers.length, 1);
  assert.equal(h.timers[0].ms, RETRY_MS[0]);
  fail = false;
  h.timers.shift()!.fn();
  const r = await h.sync.syncNow();
  assert.equal(r.ok, true);
  assert.equal(h.sync.isDirty(), false);
});

test('sync merges the cloud row into local, then pushes the merge', async () => {
  const remote = emptySave();
  remote.srs = { AS: { reps: 7 } as never };
  let pushed = '';
  let applied: unknown = null;
  const store = mem();
  store.setItem(SESSION_KEY, JSON.stringify(session({ expires_at: 9_999_999_999 })));
  const local = emptySave();
  local.srs = { KH: { reps: 1 } as never };
  const sync = createSync({
    cfg, storage: store, now: () => 5000, getLocal: () => local, setLocal: (m) => { applied = m; },
    fetchFn: async (u, i) => {
      if (u.includes('select=')) return res(200, [{ save: remote, updated_at: '2026-01-01T00:00:00Z' }]);
      pushed = String(i?.body);
      return res(201);
    },
  });
  const r = await sync.syncNow();
  assert.equal(r.ok && r.changed, true);
  const body = JSON.parse(pushed);
  assert.equal(body.user_id, 'u1');
  assert.ok(body.save.srs.AS && body.save.srs.KH);
  assert.ok((applied as { srs: Record<string, unknown> }).srs.AS);
});

test('too-big save is not pushed; signed-out does no network', async () => {
  const h = harness();
  h.store.removeItem(SESSION_KEY);
  assert.deepEqual(await h.sync.syncNow(), { ok: false, reason: 'signed-out' });
  assert.equal(h.calls.length, 0);
  const store = mem();
  store.setItem(SESSION_KEY, JSON.stringify(session({ expires_at: 9_999_999_999 })));
  const big = emptySave();
  big.images = { AS: 'x'.repeat(210 * 1024) };
  let posts = 0;
  const sync = createSync({ cfg, storage: store, getLocal: () => big, setLocal() {}, fetchFn: async (u, i) => { if (i?.method === 'POST') posts++; return u.includes('select=') ? res(200, []) : res(201); } });
  assert.deepEqual(await sync.syncNow(), { ok: false, reason: 'too-big' });
  assert.equal(posts, 0);
  assert.equal(store.getItem(STATE_KEY)?.includes('"dirty":false') ?? false, false);
});

test('save listener fires after a successful save, not after a failed one, and cannot break saving', async () => {
  const { save, setSaveListener, setSaveErrorHandler } = await import('../store.ts');
  const { buildCloudCard } = await import('../ui/cloudCard.ts');
  const { setCloudSync } = await import('./runtime.ts');
  let n = 0;
  setSaveListener(() => { n++; });
  const ok = { getItem: () => null, setItem() {} };
  assert.equal(save(emptySave(), ok), true);
  assert.equal(n, 1);
  setSaveErrorHandler(() => {});
  assert.equal(save(emptySave(), { getItem: () => null, setItem() { throw new Error('quota'); } }), false);
  assert.equal(n, 1);
  setSaveListener(() => { throw new Error('boom'); });
  assert.equal(save(emptySave(), ok), true);
  setSaveListener(null);
  setCloudSync(null);
  assert.equal(buildCloudCard(), null); // no sync registered: card hidden
});
