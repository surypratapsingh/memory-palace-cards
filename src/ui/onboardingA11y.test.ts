import assert from 'node:assert/strict';
import test from 'node:test';
import { DECK } from '../deck.ts';
import { emptySave } from '../store.ts';
import type { CardId, DrillResult, PalaceView, SaveData } from '../types.ts';
import { mountOnboarding } from './onboarding.ts';

class El {
  className = '';
  textContent = '';
  type = '';
  disabled = false;
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  classList = { add() {}, remove() {} };
  attrs = new Map<string, string>();
  children: El[] = [];
  parentElement: El | null = null;
  private on = new Map<string, Set<() => void>>();

  setAttribute(k: string, v: string) {
    this.attrs.set(k, v);
  }
  getAttribute(k: string) {
    return this.attrs.get(k) ?? null;
  }
  appendChild(c: El) {
    c.parentElement = this;
    this.children.push(c);
    return c;
  }
  removeChild(c: El) {
    this.children.splice(this.children.indexOf(c), 1);
    c.parentElement = null;
    return c;
  }
  get firstChild() {
    return this.children[0] ?? null;
  }
  addEventListener(t: string, f: () => void) {
    this.on.set(t, (this.on.get(t) ?? new Set()).add(f));
  }
  removeEventListener(t: string, f: () => void) {
    this.on.get(t)?.delete(f);
  }
  click() {
    for (const f of [...(this.on.get('click') ?? [])]) f();
  }
  find(text: string): El | undefined {
    if (this.textContent === text) return this;
    for (const c of this.children) {
      const m = c.find(text);
      if (m) return m;
    }
  }
  findByClass(cls: string): El | undefined {
    if (this.className.split(/\s+/).includes(cls)) return this;
    for (const c of this.children) {
      const m = c.findByClass(cls);
      if (m) return m;
    }
  }
}

function setup() {
  const keys = new Set<(e: KeyboardEvent) => void>();
  const g = globalThis as Record<string, unknown>;
  const old = { document: g.document, window: g.window, localStorage: g.localStorage };
  const set = (k: string, v: unknown) =>
    Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: v });
  set('document', { createElement: () => new El(), documentElement: { classList: { contains: () => false } } });
  set('window', {
    addEventListener: (_: string, f: never) => keys.add(f),
    removeEventListener: (_: string, f: never) => keys.delete(f),
  });
  set('localStorage', { setItem() {}, getItem: () => null });
  const press = (key: string) => {
    for (const f of [...keys]) f({ key, preventDefault() {} } as KeyboardEvent);
  };

  const shown: CardId[] = [];
  const view = {
    loci: [0, 1, 2].map((index) => ({ index, name: `L${index}`, room: 'Library' })),
    glideTo: async () => {},
    showCard: (i: number, c: CardId) => {
      shown[i] = c;
    },
    clearCards() {},
    setLocusMood() {},
    setFreeWalk() {},
    setGlideMs() {},
    onLocusClick: () => () => {},
    dispose() {},
  } as unknown as PalaceView;

  const root = new El();
  const done: { data: SaveData; result: DrillResult }[] = [];
  let skips = 0;
  const unmount = mountOnboarding(
    root as unknown as HTMLElement,
    view,
    emptySave(),
    (data, result) => done.push({ data, result }),
    () => skips++,
  );
  const restore = () => {
    unmount();
    for (const [k, v] of Object.entries(old)) set(k, v);
  };
  return { root, press, shown, done, skips: () => skips, restore };
}

test('onboarding: step 2 memorize provides clickable Skip [Esc] and live status banner', () => {
  const t = setup();
  try {
    t.root.find('Watch three cards')!.click();
    const banner = t.root.findByClass('onboarding-instruction-banner');
    assert.ok(banner);
    assert.equal(banner.getAttribute('role'), 'status');
    assert.equal(banner.getAttribute('aria-live'), 'polite');

    const skipBtn = t.root.find('Skip [Esc]');
    assert.ok(skipBtn, 'Step 2 memorize must expose Skip [Esc] button');
    assert.equal(skipBtn.getAttribute('aria-keyshortcuts'), 'Escape');
    assert.ok(skipBtn.className.includes('onboarding-interactive'));

    skipBtn.click();
    assert.equal(t.skips(), 1);
  } finally {
    t.restore();
  }
});

test('onboarding: step 3 recall provides clickable Skip [Esc] and preserves prior saved retry on click', () => {
  const t = setup();
  try {
    t.press(' ');
    t.press(' ');
    t.press(' ');
    t.press(' '); // enter recall
    const wrong = DECK.filter((c) => !t.shown.includes(c)).slice(0, 3);
    for (const c of wrong) {
      t.press(c[0]);
      t.press(c[1]);
    }
    t.root.find('Try again')!.click();
    t.press(' ');
    t.press(' ');
    t.press(' '); // enter recall on retry

    const skipBtn = t.root.find('Skip [Esc]');
    assert.ok(skipBtn, 'Step 3 recall must expose Skip [Esc] button');
    assert.equal(skipBtn.getAttribute('aria-keyshortcuts'), 'Escape');

    skipBtn.click();
    assert.equal(t.skips(), 0);
    assert.equal(t.done.length, 1, 'Clicking Skip [Esc] after a saved attempt must hand the save back');
  } finally {
    t.restore();
  }
});
