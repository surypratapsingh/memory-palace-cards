import assert from 'node:assert/strict';
import test from 'node:test';
import { DECK } from '../deck.ts';
import { newSrs } from '../srs.ts';
import { emptySave } from '../store.ts';
import type { SaveData } from '../types.ts';
import { mountTrainer } from './trainer.ts';

class El {
  tagName: string;
  className = '';
  textContent = '';
  type = '';
  value = '';
  placeholder = '';
  title = '';
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  classList = { add() {}, remove() {}, contains: () => false };
  attrs = new Map<string, string>();
  children: El[] = [];
  parentElement: El | null = null;
  private on = new Map<string, Set<() => void>>();

  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase();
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
  append(...items: (El | string)[]) {
    for (const item of items) {
      if (typeof item === 'string') {
        const t = new El('text');
        t.textContent = item;
        this.appendChild(t);
      } else {
        this.appendChild(item);
      }
    }
  }
  replaceChildren(...items: El[]) {
    this.children = [];
    for (const item of items) this.appendChild(item);
  }
  remove() {
    this.parentElement?.removeChild(this);
  }
  addEventListener(t: string, f: () => void) {
    const set = this.on.get(t) ?? new Set();
    set.add(f);
    this.on.set(t, set);
  }
  removeEventListener(t: string, f: () => void) {
    this.on.get(t)?.delete(f);
  }
  click() {
    for (const f of [...(this.on.get('click') ?? [])]) f();
  }
  focus() {}
  querySelector<T extends El>(sel: string): T | null {
    const cls = sel.startsWith('.') ? sel.slice(1) : null;
    if (cls && this.className.split(/\s+/).includes(cls)) return this as unknown as T;
    for (const c of this.children) {
      const m = c.querySelector<T>(sel);
      if (m) return m;
    }
    return null;
  }
  findByText(text: string): El | undefined {
    if (this.textContent === text) return this;
    for (const c of this.children) {
      const m = c.findByText(text);
      if (m) return m;
    }
  }
}

function setupTrainer(data: SaveData) {
  const g = globalThis as Record<string, unknown>;
  const old = {
    document: g.document,
    localStorage: g.localStorage,
    HTMLInputElement: g.HTMLInputElement,
    HTMLTextAreaElement: g.HTMLTextAreaElement,
    HTMLElement: g.HTMLElement,
  };
  const set = (k: string, v: unknown) =>
    Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: v });
  const docListeners = new Map<string, Set<(e: KeyboardEvent) => void>>();
  set('HTMLInputElement', El);
  set('HTMLTextAreaElement', El);
  set('HTMLElement', El);
  set('document', {
    documentElement: { classList: { contains: () => false } },
    createElement: (tag: string) => new El(tag),
    addEventListener: (t: string, f: (e: KeyboardEvent) => void) => {
      const s = docListeners.get(t) ?? new Set();
      s.add(f);
      docListeners.set(t, s);
    },
    removeEventListener: (t: string, f: (e: KeyboardEvent) => void) => {
      docListeners.get(t)?.delete(f);
    },
  });
  set('localStorage', { setItem() {}, getItem: () => null });

  const root = new El('div');
  const exits: SaveData[] = [];
  const unmount = mountTrainer(root as unknown as HTMLElement, data, (saved) => exits.push(saved));
  const restore = () => {
    unmount();
    for (const [k, v] of Object.entries(old)) set(k, v);
  };
  return { root, exits, restore };
}

test('trainer: recall screen provides a clickable Reveal (Space) button for touch/pointer users', () => {
  const data = emptySave();
  for (const card of DECK) {
    const s = newSrs(new Date('2025-01-01T00:00:00Z'));
    s.due = new Date('2099-01-01T00:00:00Z');
    data.srs[card] = s;
  }
  data.srs.AS!.due = new Date('2020-01-01T00:00:00Z');

  const t = setupTrainer(data);
  try {
    const revealBtn = t.root.findByText('Reveal (Space)');
    assert.ok(revealBtn, 'Recall screen must render a Reveal (Space) button');
    assert.equal(revealBtn.getAttribute('aria-keyshortcuts'), 'Space');

    revealBtn.click();
    assert.ok(t.root.findByText('Again (1)'), 'Clicking Reveal must show rating buttons');
    assert.ok(t.root.findByText('Easy (4)'));
  } finally {
    t.restore();
  }
});

test('trainer: active screens expose Back [Esc] button with Escape keyshortcut and exit cleanly', () => {
  const data = emptySave();
  const t = setupTrainer(data);
  try {
    const gotIt = t.root.findByText('Got it');
    assert.ok(gotIt);
    assert.equal(gotIt.getAttribute('aria-keyshortcuts'), 'Enter Space');

    const backLearn = t.root.findByText('Back [Esc]');
    assert.ok(backLearn, 'Learn screen must include Back [Esc] button');
    assert.equal(backLearn.getAttribute('aria-keyshortcuts'), 'Escape');

    backLearn.click();
    assert.equal(t.exits.length, 1);
    assert.equal(t.root.children.length, 0);
  } finally {
    t.restore();
  }
});

test('trainer: reforge Save image and end Back expose aria-keyshortcuts and mid-session exit works in recall', () => {
  const data = emptySave();
  for (const card of DECK) {
    const s = newSrs(new Date('2025-01-01T00:00:00Z'));
    s.due = new Date('2099-01-01T00:00:00Z');
    data.srs[card] = s;
  }
  const s = newSrs(new Date('2025-01-01T00:00:00Z'));
  s.due = new Date('2020-01-01T00:00:00Z');
  s.lapses = 4;
  data.srs.AS = s;

  const t = setupTrainer(data);
  try {
    t.root.findByText('Reveal (Space)')!.click();
    t.root.findByText('Again (1)')!.click();
    const saveBtn = t.root.findByText('Save image');
    assert.ok(saveBtn);
    assert.equal(saveBtn.getAttribute('aria-keyshortcuts'), 'Enter');

    saveBtn.click();
    const backRecall = t.root.findByText('Back [Esc]');
    assert.ok(backRecall, 'Recall screen must also include Back [Esc] button');
    assert.equal(backRecall.getAttribute('aria-keyshortcuts'), 'Escape');
    backRecall.click();
    assert.equal(t.exits.length, 1);
  } finally {
    t.restore();
  }
});

test('trainer: end screen Back button exposes aria-keyshortcuts=Escape and exits cleanly', () => {
  const data = emptySave();
  for (const card of DECK) {
    const s = newSrs(new Date('2025-01-01T00:00:00Z'));
    s.due = new Date('2099-01-01T00:00:00Z');
    data.srs[card] = s;
  }

  const t = setupTrainer(data);
  try {
    const endBack = t.root.findByText('Back');
    assert.ok(endBack, 'End screen must include Back button');
    assert.equal(endBack.getAttribute('aria-keyshortcuts'), 'Escape');

    endBack.click();
    assert.equal(t.exits.length, 1);
  } finally {
    t.restore();
  }
});
