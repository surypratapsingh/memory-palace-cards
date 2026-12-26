import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CARD_IMAGES } from './data/cardImages.ts';
import { DECK, cardLabel, deal, isCardId, localDay, score } from './deck.ts';
import { Rating, isDue, newSrs, recall, review, strength } from './srs.ts';
import { emptySave, importJson, latest, load, save, savePart, setSaveErrorHandler } from './store.ts';
import type { SaveData } from './types.ts';

const fakeStorage = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};

test('deck has 52 unique cards', () => {
  assert.equal(new Set(DECK).size, 52);
  assert.equal(cardLabel('TS'), '10♠');
});

test('deal is deterministic per seed and has no repeats', () => {
  assert.deepEqual(deal(52, '2026-10-20'), deal(52, '2026-10-20'));
  assert.notDeepEqual(deal(52, 'a'), deal(52, 'b'));
  assert.equal(new Set(deal(52, 'x')).size, 52);
  assert.equal(deal(5, 'x').length, 5);
  assert.equal(localDay(new Date(2026, 0, 5)), '2026-01-05');
});

test('score counts total correct and run until first error', () => {
  assert.deepEqual(score(['AS', '2S', '3S'], ['AS', '2S', '3S']), { correct: 3, run: 3, total: 3 });
  assert.deepEqual(score(['AS', '2S', '3S'], ['AS', null, '3S']), { correct: 2, run: 1, total: 3 });
  assert.deepEqual(score(['AS', '2S'], []), { correct: 0, run: 0, total: 2 });
});

test('srs: review schedules into the future and survives JSON round trip', () => {
  const t0 = new Date('2026-01-01T10:00:00Z');
  const s0 = newSrs(t0);
  assert.equal(strength(s0, t0), 'new');
  assert.equal(recall(s0, t0), 0);
  let s = JSON.parse(JSON.stringify(review(s0, Rating.Good, t0)));
  assert.ok(new Date(s.due) > t0);
  const t1 = new Date(s.due);
  assert.ok(isDue(s, t1));
  s = JSON.parse(JSON.stringify(review(s, Rating.Good, t1)));
  const r = recall(s, t1);
  assert.ok(r > 0.9 && r <= 1, `recall right after review should be high, got ${r}`);
  assert.ok(recall(s, new Date('2027-01-01')) < r, 'recall decays over time');
});

test('store: round trip, corrupt save kept, bad import rejected', () => {
  const st = fakeStorage();
  assert.deepEqual(load(st), emptySave());
  const d = emptySave();
  d.images.AS = 'Ace pilot digging';
  save(d, st);
  assert.equal(load(st).images.AS, 'Ace pilot digging');

  st.setItem('memory-palace/v1', '{broken');
  assert.deepEqual(load(st), emptySave());
  assert.equal(st.m.get('memory-palace/v1/corrupt'), '{broken');

  assert.throws(() => importJson('{"version":2}'), /save file/);
  const old = importJson('{"version":1,"srs":{},"drills":[],"settings":{"sound":true}}');
  assert.equal(old.settings.sound, true);
  assert.equal(old.settings.glideMs, 600, 'missing settings get defaults');
  assert.equal(Object.hasOwn(old, 'journey'), false, 'old saves get no journey key');

  // Contract C1: journey and drill mode survive a round trip; a bad journey is rejected.
  const c1 = { ...emptySave(), journey: { 3: { due: '2026-10-23T00:00:00.000Z' } } } as unknown as SaveData;
  c1.drills.push({ at: '', seed: 's', daily: false, sequence: [], answers: [], memorizeMs: 0, recallMs: 0, mode: 'speed' });
  const back = importJson(JSON.stringify(c1));
  assert.deepEqual(back.journey, c1.journey);
  assert.equal(back.drills[0].mode, 'speed');
  assert.throws(() => importJson('{"version":1,"srs":{},"drills":[],"journey":[]}'), /save file/);

  let err: unknown = null;
  setSaveErrorHandler((e) => (err = e));
  const full = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); } };
  assert.equal(save(d, full), false, 'save never throws');
  assert.ok(err instanceof Error);
});

test('card images are well formed', () => {
  assert.equal(CARD_IMAGES.length, 52);
  const ids = CARD_IMAGES.map((c) => c.card);
  assert.equal(new Set(ids).size, ids.length, 'duplicate card');
  for (const c of CARD_IMAGES) {
    assert.ok(isCardId(c.card), `bad card id ${c.card}`);
    assert.ok(c.image.length > 0 && c.image.length <= 60, `image length for ${c.card}`);
    assert.ok(c.hook.length > 0, `hook for ${c.card}`);
  }
});

test('store: a stale tab saves on top of the latest save, not over it', () => {
  const st = fakeStorage();
  const tabB = emptySave();
  save(tabB, st); // tab B opened on an empty save
  const tabA = load(st);
  tabA.drills.push({ at: 'a', seed: 's', daily: false, sequence: [], answers: [], memorizeMs: 0, recallMs: 0 });
  save(tabA, st); // tab A plays a drill

  tabB.settings.sound = true; // tab B, still stale, changes a setting
  savePart(tabB, ['settings'], st);
  const stored = load(st);
  assert.equal(stored.drills.length, 1, 'drill from the other tab survives');
  assert.equal(stored.settings.sound, true);
  assert.equal(tabB.drills.length, 1, 'stale tab refreshed in place');

  // a result applied to the latest save keeps both drills
  const next = latest(tabB, st);
  assert.equal(next.drills.length, 1);

  // storage failures: memory is kept, nothing throws
  const mem = emptySave();
  mem.images.AS = 'mine';
  assert.equal(latest(mem, fakeStorage()), mem, 'empty storage keeps memory');
  const bad = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
  assert.equal(latest(mem, bad), mem);
  setSaveErrorHandler(() => {});
  assert.equal(savePart(mem, ['images'], bad), false);
  assert.equal(mem.images.AS, 'mine');
  // full storage still holds the older save: progress in memory must win
  const full = { getItem: st.getItem, setItem: () => { throw new Error('quota'); } };
  save(mem, full);
  assert.equal(latest(mem, full), mem, 'a refused save keeps memory');
  save(mem, st); // works again
  const junk = fakeStorage();
  junk.setItem('memory-palace/v1', '{broken');
  assert.equal(latest(mem, junk), mem, 'corrupt storage keeps memory');

  // import still replaces
  const imp = emptySave();
  save(imp, st);
  assert.equal(load(st).drills.length, 0);
});
