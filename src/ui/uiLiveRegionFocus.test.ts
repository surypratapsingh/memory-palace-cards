import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { LOCI } from '../data/palace.ts';
import { emptySave } from '../store.ts';
import type { PalaceView } from '../types.ts';
import { mountDrill } from './drill.ts';

class El {
  tagName: string;
  id = '';
  className = '';
  textContent = '';
  type = '';
  disabled = false;
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  attrs = new Map<string, string>();
  children: El[] = [];
  parentElement: El | null = null;
  focused = false;
  private on = new Map<string, Set<(e: unknown) => void>>();
  private onFocus?: () => void;

  constructor(tag = 'div', onFocus?: () => void) {
    this.tagName = tag.toUpperCase();
    this.onFocus = onFocus;
  }

  get firstChild(): El | null {
    return this.children[0] ?? null;
  }
  setAttribute(k: string, v: string) {
    this.attrs.set(k, v);
  }
  getAttribute(k: string) {
    return this.attrs.get(k) ?? null;
  }
  appendChild<T extends El>(c: T): T {
    c.parentElement = this;
    this.children.push(c);
    return c;
  }
  removeChild<T extends El>(c: T): T {
    const i = this.children.indexOf(c);
    if (i >= 0) {
      this.children.splice(i, 1);
      c.parentElement = null;
    }
    return c;
  }
  append(...items: El[]) {
    for (const item of items) this.appendChild(item);
  }
  addEventListener(t: string, f: (e: unknown) => void) {
    const set = this.on.get(t) ?? new Set();
    set.add(f);
    this.on.set(t, set);
  }
  removeEventListener(t: string, f: (e: unknown) => void) {
    this.on.get(t)?.delete(f);
  }
  click() {
    for (const f of [...(this.on.get('click') ?? [])]) f({});
  }
  focus() {
    this.focused = true;
    this.onFocus?.();
  }
  find(pred: (el: El) => boolean): El | undefined {
    if (pred(this)) return this;
    for (const c of this.children) {
      const m = c.find(pred);
      if (m) return m;
    }
    return undefined;
  }
}

test('index.html does not wrap #ui in aria-live=polite while preserving #save-error status role', () => {
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  assert.match(html, /<div\s+id="ui"\s*>/);
  assert.doesNotMatch(html, /<div[^>]*id="ui"[^>]*aria-live=/);
  assert.match(html, /<div\s+id="save-error"\s+role="status"/);
});

test('drill.css defines visible focus-visible outlines on .drill-btn and .picker-card', () => {
  const css = readFileSync(new URL('./drill.css', import.meta.url), 'utf8');
  assert.match(css, /\.drill-btn:focus-visible\s*\{[^}]*outline:\s*2px\s+solid/);
  assert.match(css, /\.picker-card:focus-visible:not\(:disabled\)\s*\{[^}]*outline:\s*2px\s+solid/);
});

test('drill timer opts out of live announcements and quit dialog sets ARIA semantics and restores focus', () => {
  const g = globalThis as Record<string, unknown>;
  const old = {
    document: g.document,
    window: g.window,
    localStorage: g.localStorage,
  };
  let activeElement: El | null = null;
  const doc = {
    documentElement: { classList: { contains: () => false } },
    get activeElement() {
      return activeElement;
    },
    createElement: (tag: string) => {
      const el = new El(tag, () => {
        activeElement = el;
      });
      return el;
    },
  };
  const win = {
    addEventListener() {},
    removeEventListener() {},
  };
  Object.defineProperty(g, 'document', { configurable: true, writable: true, value: doc });
  Object.defineProperty(g, 'window', { configurable: true, writable: true, value: win });
  Object.defineProperty(g, 'localStorage', { configurable: true, writable: true, value: { setItem() {}, getItem: () => null } });

  const view: PalaceView = {
    loci: LOCI,
    glideTo: () => Promise.resolve(),
    showCard() {},
    clearCards() {},
    setLocusMood() {},
    setFreeWalk() {},
    setGlideMs() {},
    onLocusClick: () => () => {},
    dispose() {},
  };

  const root = new El('div');
  const unmount = mountDrill(
    root as unknown as HTMLElement,
    view,
    emptySave(),
    { level: 0, daily: false },
    () => {},
  );

  try {
    const startBtn = root.find((el) => el.tagName === 'BUTTON' && el.textContent.includes('Start'));
    assert.ok(startBtn);
    startBtn.click();

    const timer = root.find((el) => el.className.includes('drill-timer'));
    assert.ok(timer);
    assert.equal(timer.getAttribute('aria-live'), 'off');

    const quitBtn = root.find((el) => el.tagName === 'BUTTON' && el.textContent === 'Quit [Esc]');
    assert.ok(quitBtn);
    quitBtn.focus();
    quitBtn.click();

    const dialog = root.find((el) => el.className.includes('drill-confirm-box'));
    assert.ok(dialog);
    assert.equal(dialog.getAttribute('role'), 'dialog');
    assert.equal(dialog.getAttribute('aria-modal'), 'true');
    const titleId = dialog.getAttribute('aria-labelledby');
    assert.ok(titleId);
    const title = dialog.find((el) => el.id === titleId);
    assert.equal(title?.textContent, 'Quit Drill?');

    const continueBtn = dialog.find((el) => el.tagName === 'BUTTON' && el.textContent === 'Continue Drill');
    assert.ok(continueBtn);
    assert.equal(activeElement, continueBtn);

    continueBtn.click();
    assert.equal(activeElement, quitBtn);
  } finally {
    unmount();
    Object.defineProperty(g, 'document', { configurable: true, writable: true, value: old.document });
    Object.defineProperty(g, 'window', { configurable: true, writable: true, value: old.window });
    Object.defineProperty(g, 'localStorage', { configurable: true, writable: true, value: old.localStorage });
  }
});
