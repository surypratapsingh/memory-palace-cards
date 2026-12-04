/**
 * Merge a local save with a cloud save. Pure, no I/O. Nothing local is ever lowered or dropped.
 * - srs / journey: per key, keep the state with more reviews (tie: later last_review, then local).
 * - drills: union by start time + seed, oldest first.
 * - locusStats: per locus, keep the entry with more tries. streak: later day wins, counts max.
 * - images: local text wins on conflict, remote fills the gaps.
 * - settings: the newer side wins, missing keys come from the other side.
 */
import type { SaveData } from '../types.ts';

type Rec = Record<string, unknown>;
const isObj = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

function lastReview(s: Rec): number {
  const t = Date.parse(String(s.last_review ?? ''));
  return Number.isFinite(t) ? t : 0;
}

function betterSrs(a: unknown, b: unknown): unknown {
  if (!isObj(a)) return b ?? a;
  if (!isObj(b)) return a;
  if (num(a.reps) !== num(b.reps)) return num(a.reps) > num(b.reps) ? a : b;
  return lastReview(b) > lastReview(a) ? b : a;
}

function perKey(a: unknown, b: unknown, pick: (x: unknown, y: unknown) => unknown): Rec {
  const l = isObj(a) ? a : {};
  const r = isObj(b) ? b : {};
  const out: Rec = {};
  for (const k of new Set([...Object.keys(l), ...Object.keys(r)])) {
    if (k === '__proto__') continue;
    out[k] = k in l && k in r ? pick(l[k], r[k]) : (k in l ? l[k] : r[k]);
  }
  return out;
}

function betterStat(a: unknown, b: unknown): unknown {
  if (!isObj(a)) return b ?? a;
  if (!isObj(b)) return a;
  return num(b.tries) > num(a.tries) ? b : a;
}

function mergeDrills(a: unknown, b: unknown): unknown[] {
  const seen = new Set<string>();
  const out: Rec[] = [];
  for (const d of [...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])]) {
    if (!isObj(d)) continue;
    const k = `${d.at}|${d.seed}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(d);
  }
  return out.sort((x, y) => String(x.at).localeCompare(String(y.at)));
}

function mergeStreak(a: unknown, b: unknown): unknown {
  if (!isObj(a)) return b ?? a;
  if (!isObj(b)) return a;
  const la = String(a.lastDay ?? '');
  const lb = String(b.lastDay ?? '');
  const lastDay = la >= lb ? la : lb;
  const winner = la === lb ? null : la > lb ? a : b;
  return {
    lastDay,
    count: winner ? num(winner.count) : Math.max(num(a.count), num(b.count)),
    freezes: Math.max(num(a.freezes), num(b.freezes)),
  };
}

export function mergeSaves(local: unknown, remote: unknown, localTime = 0, remoteTime = 0): SaveData {
  const l: Rec = isObj(local) ? local : {};
  const r: Rec = isObj(remote) ? remote : {};
  const newer = localTime >= remoteTime ? l.settings : r.settings;
  const older = localTime >= remoteTime ? r.settings : l.settings;
  const out: Rec = { ...r, ...l };
  out.version = 1;
  out.images = { ...(isObj(r.images) ? r.images : {}), ...(isObj(l.images) ? l.images : {}) };
  out.srs = perKey(l.srs, r.srs, betterSrs);
  out.drills = mergeDrills(l.drills, r.drills);
  out.locusStats = perKey(l.locusStats, r.locusStats, betterStat);
  out.streak = mergeStreak(l.streak, r.streak);
  out.settings = { ...(isObj(older) ? older : {}), ...(isObj(newer) ? newer : {}) };
  if (l.journey !== undefined || r.journey !== undefined) out.journey = perKey(l.journey, r.journey, betterSrs);
  return out as unknown as SaveData;
}
