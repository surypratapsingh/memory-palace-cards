import assert from 'node:assert/strict';
import test from 'node:test';
import { deal, localDay } from '../deck.ts';
import { emptySave } from '../store.ts';
import { mountHome } from './home.ts';

class El {
  tagName: string;
  className = '';
  textContent = '';
  type = '';
  value = '';
  accept = '';
  disabled = false;
  style: Record<string, string> = {};
  attrs = new Map<string, string>();
  children: El[] = [];
  private on = new Map<string, Set<() => void>>();

  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase();
  }

  setAttribute(k: string, v: string) {
    this.attrs.set(k, v);
    if (k === 'class') this.className = v;
  }
  getAttribute(k: string) {
    return this.attrs.get(k) ?? null;
  }
  appendChild<T extends El>(c: T): T {
    this.children.push(c);
    return c;
  }
  addEventListener(t: string, f: () => void) {
    const s = this.on.get(t) ?? new Set();
    s.add(f);
    this.on.set(t, s);
  }
  removeEventListener(t: string, f: () => void) {
    this.on.get(t)?.delete(f);
  }
  click() {
    for (const f of [...(this.on.get('click') ?? [])]) f();
  }
  findByClass(cls: string): El | undefined {
    if (this.className.split(/\s+/).includes(cls)) return this;
    for (const c of this.children) {
      const m = c.findByClass(cls);
      if (m) return m;
    }
  }
  findAllByText(text: string, out: El[] = []): El[] {
    if (this.textContent === text) out.push(this);
    for (const c of this.children) c.findAllByText(text, out);
    return out;
  }
}

test('home: streak pill, sparkline SVG, and locked ladder icons expose proper ARIA attributes and clear copy timer on unmount', async () => {
  const g = globalThis as Record<string, unknown>;
  const old = {
    document: g.document,
    navigator: g.navigator,
    setTimeout: g.setTimeout,
    clearTimeout: g.clearTimeout,
  };
  const set = (k: string, v: unknown) =>
    Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: v });

  const clearedIds: unknown[] = [];
  const pendingTimers: Array<{ id: number; fn: () => void }> = [];
  let nextTimerId = 1;

  set('document', {
    createElement: (tag: string) => new El(tag),
    createElementNS: (_ns: string, tag: string) => new El(tag),
  });
  set('navigator', {
    clipboard: {
      writeText: async () => {},
    },
  });
  set('setTimeout', (fn: () => void) => {
    const id = nextTimerId++;
    pendingTimers.push({ id, fn });
    return id;
  });
  set('clearTimeout', (id: unknown) => {
    clearedIds.push(id);
  });

  const today = localDay();
  const seq = deal(3, today);
  const data = emptySave();
  data.streak = { lastDay: today, count: 5, freezes: 1 };
  data.drills.push({
    at: new Date().toISOString(),
    seed: today,
    daily: true,
    sequence: seq,
    answers: [...seq],
    memorizeMs: 9000,
    recallMs: 5000,
  });

  const root = new El('div');
  const unmount = mountHome(root as unknown as HTMLElement, data, {
    train() {},
    drill() {},
    settings() {},
    replaceSave() {},
  });

  try {
    const streakPill = root.findByClass('home-streak-pill');
    assert.ok(streakPill);
    assert.equal(streakPill.getAttribute('aria-label'), 'Streak: 5 days, 1 freezes');

    const sparkSvg = root.findByClass('sparkline-svg');
    assert.ok(sparkSvg);
    assert.equal(sparkSvg.getAttribute('role'), 'img');
    assert.equal(sparkSvg.getAttribute('aria-label'), 'Accuracy trend over last 1 drills: latest 100%');

    const lockIcons = root.findAllByText('🔒');
    assert.ok(lockIcons.length > 0);
    for (const icon of lockIcons) {
      assert.equal(icon.getAttribute('aria-hidden'), 'true');
    }

    const copyBtns = root.findAllByText('Copy Result');
    assert.equal(copyBtns.length, 1);
    copyBtns[0].click();
    await Promise.resolve();
    assert.equal(copyBtns[0].textContent, 'Copied!');
    assert.equal(pendingTimers.length, 1);

    unmount();
    assert.ok(clearedIds.includes(pendingTimers[0].id), 'unmount must clear pending copyTimeout');
  } finally {
    for (const [k, v] of Object.entries(old)) set(k, v);
  }
});
