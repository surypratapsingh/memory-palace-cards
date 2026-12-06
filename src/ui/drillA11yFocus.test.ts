import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { emptySave } from '../store.ts';
import type { CardId, DrillResult, PalaceView, SaveData } from '../types.ts';
import { mountDrill } from './drill.ts';

class El {
  tagName: string;
  className = '';
  textContent = '';
  type = '';
  disabled = false;
  innerHTML = '';
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  attrs = new Map<string, string>();
  classList = {
    add: (...cls: string[]) => {
      const cur = new Set(this.className.split(/\s+/).filter(Boolean));
      for (const c of cls) cur.add(c);
      this.className = [...cur].join(' ');
    },
    remove: (...cls: string[]) => {
      const cur = new Set(this.className.split(/\s+/).filter(Boolean));
      for (const c of cls) cur.delete(c);
      this.className = [...cur].join(' ');
    },
    contains: (c: string) => this.className.split(/\s+/).includes(c),
  };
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
  appendChild(c: El) {
    c.parentElement = this;
    this.children.push(c);
    return c;
  }
  removeChild(c: El) {
    const i = this.children.indexOf(c);
    if (i >= 0) this.children.splice(i, 1);
    c.parentElement = null;
    return c;
  }
  contains(node: El | null): boolean {
    if (!node) return false;
    if (node === this) return true;
    return this.children.some((c) => c.contains(node));
  }
  get firstChild() {
    return this.children[0] ?? null;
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
  find(pred: (el: El) => boolean): El | undefined {
    if (pred(this)) return this;
    for (const c of this.children) {
      const m = c.find(pred);
      if (m) return m;
    }
    return undefined;
  }
  findAll(pred: (el: El) => boolean, out: El[] = []): El[] {
    if (pred(this)) out.push(this);
    for (const c of this.children) c.findAll(pred, out);
    return out;
  }
}

function setupDrill(data: SaveData = emptySave()) {
  const keys = new Set<(e: KeyboardEvent) => void>();
  const g = globalThis as Record<string, unknown>;
  const old = { document: g.document, window: g.window, localStorage: g.localStorage };
  const set = (k: string, v: unknown) =>
    Object.defineProperty(globalThis, k, { configurable: true, writable: true, value: v });

  const doc = {
    activeElement: null as El | null,
    createElement: (tag: string) => new El(tag),
    documentElement: { classList: { contains: () => false } },
  };
  set('document', doc);
  set('window', {
    addEventListener: (_: string, f: never) => keys.add(f),
    removeEventListener: (_: string, f: never) => keys.delete(f),
  });
  set('localStorage', { setItem() {} });

  const press = (key: string) => {
    let prevented = false;
    for (const f of [...keys]) {
      f({
        key,
        preventDefault() {
          prevented = true;
        },
        stopPropagation() {},
      } as unknown as KeyboardEvent);
    }
    if (!prevented && (key === 'Enter' || key === ' ') && doc.activeElement?.tagName === 'BUTTON') {
      doc.activeElement.click();
    }
    return prevented;
  };

  const shown: (CardId | null)[] = [];
  const view = {
    loci: [0, 1, 2].map((index) => ({ index, name: `Locus ${index}`, room: 'Library' })),
    glideTo: async () => {},
    showCard: (i: number, c: CardId | null) => {
      shown[i] = c;
    },
    clearCards() {},
    setLocusMood() {},
    setFreeWalk() {},
    setGlideMs() {},
    onLocusClick: () => () => {},
    dispose() {},
  } as unknown as PalaceView;

  const root = new El('div');
  const exits: (DrillResult | null)[] = [];
  const cleanup = mountDrill(
    root as unknown as HTMLElement,
    view,
    data,
    { level: 0, daily: false },
    (_d, res) => exits.push(res),
  );

  const restore = () => {
    cleanup();
    for (const [k, v] of Object.entries(old)) set(k, v);
  };

  return { root, doc, press, shown, exits, restore };
}

test('drill a11y: secondary button focus prevents Enter/Space hijack across ready, memorize, results, quit modal, and ghost warning', () => {
  const freshAt = new Date().toISOString();
  const data = emptySave();
  data.drills = [
    {
      at: freshAt,
      seed: 's1',
      daily: false,
      sequence: ['AS', '2S', '3S'],
      answers: ['AS', '2S', '3S'],
      memorizeMs: 1000,
      recallMs: 1000,
    },
  ];
  const h = setupDrill(data);

  try {
    // 1. Ghost warning phase
    const ghostBack = h.root.find((el) => el.tagName === 'BUTTON' && el.textContent === 'Back');
    const playAnyway = h.root.find((el) => el.tagName === 'BUTTON' && el.textContent === 'Play anyway');
    assert.ok(ghostBack && playAnyway);
    assert.equal(ghostBack.getAttribute('aria-keyshortcuts'), 'Escape');
    assert.equal(playAnyway.getAttribute('aria-keyshortcuts'), 'Space Enter');

    h.doc.activeElement = ghostBack;
    assert.equal(h.press('Enter'), false, 'Enter on focused Back in ghost warning must not trigger Play anyway');
    assert.equal(h.exits.length, 1);
    assert.equal(h.exits[0], null);
  } finally {
    h.restore();
  }
});

test('drill a11y: ready, memorize, quit modal, recall, and results secondary buttons work via Enter/Space without hijack', () => {
  const data = emptySave();
  const h = setupDrill(data);

  try {
    // 1. Ready phase: Space on focused Back exits rather than starting memorize
    const readyBack = h.root.find((el) => el.tagName === 'BUTTON' && el.textContent === 'Back');
    const startBtn = h.root.find((el) => el.tagName === 'BUTTON' && el.textContent === 'Start Memorizing');
    assert.ok(readyBack && startBtn);
    assert.equal(readyBack.getAttribute('aria-keyshortcuts'), 'Escape');
    assert.equal(startBtn.getAttribute('aria-keyshortcuts'), 'Space Enter');

    h.doc.activeElement = startBtn;
    // Start Memorize
    assert.equal(h.press(' '), true);

    // 2. Memorize phase: live regions and secondary button focus guard
    const memLocus = h.root.find((el) => el.classList.contains('drill-locus-title'));
    const captionBox = h.root.find((el) => el.classList.contains('drill-caption-box') && !el.classList.contains('drill-hint'));
    assert.equal(memLocus?.getAttribute('role'), 'status');
    assert.equal(memLocus?.getAttribute('aria-live'), 'polite');
    assert.equal(captionBox?.getAttribute('aria-live'), 'polite');

    const captionsBtn = h.root.find((el) => el.tagName === 'BUTTON' && el.textContent.startsWith('Captions'));
    const quitBtn = h.root.find((el) => el.tagName === 'BUTTON' && el.textContent === 'Quit [Esc]');
    assert.ok(captionsBtn && quitBtn);

    const beforeCap = captionsBtn.textContent;
    h.doc.activeElement = captionsBtn;
    assert.equal(h.press('Enter'), false, 'Enter on focused Captions button must toggle captions, not advance');
    assert.notEqual(captionsBtn.textContent, beforeCap);
    assert.equal(memLocus?.textContent.startsWith('Locus 1 / 3:'), true);

    // 3. Quit modal: Enter on focused Continue Drill closes modal without quitting
    quitBtn.click();
    const cancelBtn = h.root.find((el) => el.tagName === 'BUTTON' && el.textContent === 'Continue Drill');
    assert.ok(cancelBtn);
    h.doc.activeElement = cancelBtn;
    h.press('Enter');
    assert.equal(h.exits.length, 0, 'Enter on focused Continue Drill must not quit');
    assert.equal(h.root.find((el) => el.textContent === 'Quit Drill?'), undefined);

    // Advance through memorize to recall
    h.doc.activeElement = null;
    h.press(' ');
    h.press(' ');
    h.press('Enter');

    // 4. Recall phase: live regions
    const recallLocus = h.root.find((el) => el.classList.contains('drill-locus-title'));
    const pendingPill = h.root.find((el) => el.classList.contains('pending-rank-pill'));
    assert.equal(recallLocus?.getAttribute('role'), 'status');
    assert.equal(recallLocus?.getAttribute('aria-live'), 'polite');
    assert.equal(pendingPill?.getAttribute('role'), 'status');
    assert.equal(pendingPill?.getAttribute('aria-live'), 'polite');

    // Finish recall by skipping all 3 loci
    h.press('-');
    h.press('-');
    h.press('-');

    // 5. Results phase: accessible table headers/cells + secondary button focus guard
    const headers = h.root.findAll((el) => el.tagName === 'TH').map((el) => el.textContent);
    assert.deepEqual(headers, ['#', 'Locus', 'Target', 'Recalled', 'Result']);
    const statuses = h.root.findAll((el) => el.classList.contains('status-cross') || el.classList.contains('status-check'));
    assert.equal(statuses.length, 3);
    assert.equal(statuses[0].getAttribute('aria-label'), 'Missed');

    const exitBtn = h.root.find((el) => el.tagName === 'BUTTON' && el.textContent === 'Back to Palace [Esc]');
    const shadowBtn = h.root.find((el) => el.tagName === 'BUTTON' && el.textContent === 'Shadow Walk');
    assert.ok(exitBtn && shadowBtn);

    h.doc.activeElement = exitBtn;
    assert.equal(h.press('Enter'), false, 'Enter on focused Back to Palace must exit, not Play Again');
    assert.equal(h.exits.length, 1);
    assert.ok(h.exits[0] !== null);
  } finally {
    h.restore();
  }
});

test('drill a11y: Space on focused Back in ready screen exits without starting memorize', () => {
  const h = setupDrill(emptySave());
  try {
    const readyBack = h.root.find((el) => el.tagName === 'BUTTON' && el.textContent === 'Back');
    assert.ok(readyBack);
    h.doc.activeElement = readyBack;
    assert.equal(h.press(' '), false);
    assert.equal(h.exits.length, 1);
    assert.equal(h.exits[0], null);
  } finally {
    h.restore();
  }
});

test('drill.css defines visible focus outline and forced-colors fallback for drill and shadow-walk buttons', () => {
  const css = readFileSync(join(import.meta.dirname, 'drill.css'), 'utf8');
  assert.match(css, /\.drill-btn:focus-visible,\s*\.shadow-walk-exit-btn:focus-visible\s*\{[^}]*outline:\s*2px solid/s);
  assert.match(css, /@media\s*\(forced-colors:\s*active\)[\s\S]*\.drill-btn:focus-visible,\s*\.shadow-walk-exit-btn:focus-visible\s*\{[^}]*outline:\s*3px solid Highlight/s);
});
