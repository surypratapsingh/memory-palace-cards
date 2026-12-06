import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { emptySave } from '../store.ts';
import type { PalaceView } from '../types.ts';
import { mountShadowWalk } from './shadowWalk.ts';

class El {
  className = '';
  textContent = '';
  type = '';
  style: Record<string, string> = {};
  attrs = new Map<string, string>();
  children: El[] = [];
  private on = new Map<string, Set<() => void>>();

  setAttribute(k: string, v: string) {
    this.attrs.set(k, v);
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
  findByClass(cls: string): El | undefined {
    if (this.className.split(/\s+/).includes(cls)) return this;
    for (const c of this.children) {
      const m = c.findByClass(cls);
      if (m) return m;
    }
  }
}

test('shadowWalk: exit button exposes Escape keyshortcut and prompt panel is a polite live status region', () => {
  const g = globalThis as Record<string, unknown>;
  const old = { document: g.document, window: g.window };
  const set = (k: string, v: unknown) =>
    Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: v });
  set('document', { createElement: () => new El() });
  set('window', { addEventListener() {}, removeEventListener() {} });

  const view = {
    loci: [{ index: 0, name: 'Oak Door', room: 'Library' }],
    setFreeWalk() {},
    clearCards() {},
    onLocusClick: () => () => {},
  } as unknown as PalaceView;

  const root = new El();
  const unmount = mountShadowWalk(root as unknown as HTMLElement, view, emptySave(), () => {});
  try {
    const exitBtn = root.findByClass('shadow-walk-exit-btn');
    assert.ok(exitBtn);
    assert.equal(exitBtn.getAttribute('aria-keyshortcuts'), 'Escape');

    const promptPanel = root.findByClass('shadow-walk-prompt-panel');
    assert.ok(promptPanel);
    assert.equal(promptPanel.getAttribute('role'), 'status');
    assert.equal(promptPanel.getAttribute('aria-live'), 'polite');
    assert.equal(promptPanel.getAttribute('aria-atomic'), 'true');
  } finally {
    unmount();
    for (const [k, v] of Object.entries(old)) set(k, v);
  }
});

test('drill.css: .shadow-walk-exit-btn defines a :focus-visible rule with outline', () => {
  const dir = dirname(fileURLToPath(import.meta.url));
  const css = readFileSync(join(dir, 'drill.css'), 'utf8');
  assert.match(css, /\.shadow-walk-exit-btn:focus-visible\s*\{[^}]*outline:/);
});
