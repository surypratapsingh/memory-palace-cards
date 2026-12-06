import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { EYE_HEIGHT, LOCI, viewpoint } from '../data/palace.ts';
import { createPalaceView } from './palaceView.ts';

// Keep the existing source-level wiring check
const palaceViewSrc = readFileSync(new URL('./palaceView.ts', import.meta.url), 'utf8');

test('palaceView creates a real free-walk controller', () => {
  assert.match(palaceViewSrc, /const freeWalk = createFreeWalk\(\);/);
  assert.doesNotMatch(palaceViewSrc, /const freeWalk\s*=\s*null/);
});

type ListenerEntry = {
  type: string;
  fn: EventListenerOrEventListenerObject;
  capture: boolean;
};

class FakeTarget {
  listeners: ListenerEntry[] = [];

  addEventListener(
    type: string,
    fn: EventListenerOrEventListenerObject,
    opts?: boolean | AddEventListenerOptions,
  ): void {
    const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
    this.listeners.push({ type, fn, capture });
  }

  removeEventListener(
    type: string,
    fn: EventListenerOrEventListenerObject,
    opts?: boolean | EventListenerOptions,
  ): void {
    const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
    const idx = this.listeners.findIndex(
      (entry) => entry.type === type && entry.fn === fn && entry.capture === capture,
    );
    if (idx >= 0) this.listeners.splice(idx, 1);
  }

  dispatch(type: string, event: Record<string, unknown> = {}): void {
    const payload = {
      type,
      preventDefault() {},
      stopPropagation() {},
      stopImmediatePropagation() {},
      ...event,
    };
    for (const entry of [...this.listeners]) {
      if (entry.type !== type) continue;
      if (typeof entry.fn === 'function') {
        entry.fn(payload as unknown as Event);
      } else {
        entry.fn.handleEvent(payload as unknown as Event);
      }
    }
  }
}

class FakeElement extends FakeTarget {
  tagName: string;
  children: FakeElement[] = [];
  parentElement: FakeElement | null = null;
  style: Record<string, string> = {};
  attributes = new Map<string, string>();
  classList = { contains: () => false };
  width = 800;
  height = 600;
  clientWidth = 800;
  clientHeight = 600;
  ownerDocument: unknown = null;
  capturedPointer: number | null = null;
  requestPointerLock?: ((opts?: PointerLockOptions) => Promise<void> | void) | undefined;

  constructor(tagName = 'div') {
    super();
    this.tagName = tagName.toUpperCase();
  }

  appendChild(child: FakeElement): FakeElement {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  removeChild(child: FakeElement): FakeElement {
    const idx = this.children.indexOf(child);
    if (idx >= 0) this.children.splice(idx, 1);
    child.parentElement = null;
    return child;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, String(value));
  }

  getBoundingClientRect(): DOMRect {
    return {
      left: 0,
      top: 0,
      width: this.clientWidth || 800,
      height: this.clientHeight || 600,
      right: this.clientWidth || 800,
      bottom: this.clientHeight || 600,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    };
  }

  setPointerCapture(id: number): void {
    this.capturedPointer = id;
  }

  hasPointerCapture(id: number): boolean {
    return this.capturedPointer === id;
  }

  releasePointerCapture(id: number): void {
    if (this.capturedPointer === id) this.capturedPointer = null;
  }
}

function createFakeWebGL2Context(): Record<string, unknown> {
  const enums: Record<string, number> = {
    VERSION: 0x1f02,
    MAX_TEXTURE_IMAGE_UNITS: 0x8872,
    MAX_VERTEX_TEXTURE_IMAGE_UNITS: 0x8b4c,
    MAX_COMBINED_TEXTURE_IMAGE_UNITS: 0x8b4d,
    MAX_TEXTURE_SIZE: 0x0d33,
    MAX_CUBE_MAP_TEXTURE_SIZE: 0x851c,
    MAX_VERTEX_ATTRIBS: 0x8869,
    MAX_VERTEX_UNIFORM_VECTORS: 0x8dfb,
    MAX_VARYING_VECTORS: 0x8dfc,
    MAX_FRAGMENT_UNIFORM_VECTORS: 0x8dfd,
    MAX_SAMPLES: 0x8d57,
    SAMPLES: 0x80a9,
    SCISSOR_BOX: 0x0c10,
    VIEWPORT: 0x0ba2,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    MAX_TEXTURE_MAX_ANISOTROPY_EXT: 0x84ff,
    HIGH_FLOAT: 0x8df2,
    MEDIUM_FLOAT: 0x8df1,
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    LINK_STATUS: 0x8b82,
    COMPILE_STATUS: 0x8b81,
    ACTIVE_UNIFORMS: 0x8b86,
    ACTIVE_ATTRIBUTES: 0x8b89,
  };
  let nextId = 1;
  const base: Record<string, unknown> = {
    ...enums,
    getContextAttributes: () => ({ alpha: true, antialias: true }),
    getParameter: (param: number) => {
      if (param === enums.VERSION) return 'WebGL 2.0 (Mock)';
      if (param === enums.SCISSOR_BOX || param === enums.VIEWPORT) return new Int32Array([0, 0, 800, 600]);
      if (param === enums.SAMPLES) return 0;
      if (param === enums.MAX_SAMPLES) return 4;
      if (param === enums.MAX_TEXTURE_SIZE || param === enums.MAX_CUBE_MAP_TEXTURE_SIZE) return 4096;
      return 16;
    },
    getExtension: (name: string) => {
      if (name === 'EXT_texture_filter_anisotropic') {
        return { MAX_TEXTURE_MAX_ANISOTROPY_EXT: enums.MAX_TEXTURE_MAX_ANISOTROPY_EXT };
      }
      return null;
    },
    getShaderPrecisionFormat: () => ({ precision: 23, rangeMin: 127, rangeMax: 127 }),
    getShaderParameter: () => true,
    getProgramParameter: (_program: unknown, pname: number) =>
      pname === enums.ACTIVE_UNIFORMS || pname === enums.ACTIVE_ATTRIBUTES ? 0 : true,
    getShaderInfoLog: () => '',
    getProgramInfoLog: () => '',
    getUniformLocation: () => ({}),
    getAttribLocation: () => 0,
    checkFramebufferStatus: () => enums.FRAMEBUFFER_COMPLETE,
    createFramebuffer: () => ({ id: nextId++ }),
    createTexture: () => ({ id: nextId++ }),
    createBuffer: () => ({ id: nextId++ }),
    createShader: () => ({ id: nextId++ }),
    createProgram: () => ({ id: nextId++ }),
    createVertexArray: () => ({ id: nextId++ }),
    createRenderbuffer: () => ({ id: nextId++ }),
  };
  return new Proxy(base, {
    get(target, prop) {
      if (prop in target) return target[prop as string];
      if (typeof prop === 'string' && prop === prop.toUpperCase()) return 0;
      return () => undefined;
    },
  });
}

interface EnvHandles {
  win: FakeTarget & { devicePixelRatio: number; innerWidth: number; innerHeight: number };
  doc: FakeTarget & {
    documentElement: FakeElement;
    visibilityState: string;
    pointerLockElement: unknown;
    exitPointerLock: () => void;
    createElement: (tag: string) => unknown;
    createElementNS: (_ns: string, tag: string) => unknown;
  };
  container: FakeElement;
  canvas: FakeElement;
  rafCallbacks: Map<number, (time: number) => void>;
  triggerResize: (width: number, height: number) => void;
  stepFrame: (nowMs: number) => void;
  setNow: (ms: number) => void;
  exitLockCount: () => number;
  cleanup: () => void;
}

function setupPalaceEnv(): EnvHandles {
  const g = globalThis as Record<string, unknown>;
  const origDoc = Object.getOwnPropertyDescriptor(g, 'document');
  const origWin = Object.getOwnPropertyDescriptor(g, 'window');
  const origSelf = Object.getOwnPropertyDescriptor(g, 'self');
  const origRO = Object.getOwnPropertyDescriptor(g, 'ResizeObserver');
  const origHTML = Object.getOwnPropertyDescriptor(g, 'HTMLElement');
  const origPerf = Object.getOwnPropertyDescriptor(g, 'performance');
  const origRaf = Object.getOwnPropertyDescriptor(g, 'requestAnimationFrame');
  const origCaf = Object.getOwnPropertyDescriptor(g, 'cancelAnimationFrame');

  let nowMs = 1000;
  let nextRafId = 1;
  const rafCallbacks = new Map<number, (time: number) => void>();
  let roCallback: ResizeObserverCallback | null = null;
  let unlockCalls = 0;

  const gl = createFakeWebGL2Context();
  const canvas = new FakeElement('canvas');
  (canvas as unknown as { getContext: (kind: string) => unknown }).getContext = (kind: string) => {
    if (kind === 'webgl2') return gl;
    if (kind === '2d') return { fillRect() {}, strokeRect() {}, fillText() {}, drawImage() {} };
    return null;
  };

  const docTarget = new FakeTarget();
  const docElement = new FakeElement('html');
  const doc = Object.assign(docTarget, {
    documentElement: docElement,
    visibilityState: 'visible',
    pointerLockElement: null as unknown,
    exitPointerLock: () => {
      unlockCalls++;
      doc.pointerLockElement = null;
    },
    createElement: (tag: string) => {
      if (tag === 'canvas') {
        const c = new FakeElement('canvas');
        (c as unknown as { getContext: (kind: string) => unknown }).getContext = (kind: string) =>
          kind === '2d' ? { fillRect() {}, strokeRect() {}, fillText() {}, drawImage() {} } : gl;
        return c;
      }
      return new FakeElement(tag);
    },
    createElementNS: (_ns: string, tag: string) => {
      if (tag === 'canvas') return canvas;
      return new FakeElement(tag);
    },
  });
  canvas.ownerDocument = doc;

  const win = Object.assign(new FakeTarget(), {
    devicePixelRatio: 2,
    innerWidth: 800,
    innerHeight: 600,
  });

  const raf = (cb: (time: number) => void) => {
    const id = nextRafId++;
    rafCallbacks.set(id, cb);
    return id;
  };
  const caf = (id: number) => {
    rafCallbacks.delete(id);
  };

  class FakeResizeObserver {
    constructor(cb: ResizeObserverCallback) {
      roCallback = cb;
    }
    observe(): void {}
    disconnect(): void {
      roCallback = null;
    }
    unobserve(): void {}
  }

  Object.defineProperty(g, 'document', { configurable: true, value: doc });
  Object.defineProperty(g, 'window', { configurable: true, value: win });
  Object.defineProperty(g, 'self', {
    configurable: true,
    value: { requestAnimationFrame: raf, cancelAnimationFrame: caf },
  });
  Object.defineProperty(g, 'ResizeObserver', { configurable: true, value: FakeResizeObserver });
  Object.defineProperty(g, 'HTMLElement', { configurable: true, value: FakeElement });
  Object.defineProperty(g, 'requestAnimationFrame', { configurable: true, value: raf });
  Object.defineProperty(g, 'cancelAnimationFrame', { configurable: true, value: caf });
  Object.defineProperty(g, 'performance', { configurable: true, value: { now: () => nowMs } });

  const container = new FakeElement('div');
  container.clientWidth = 800;
  container.clientHeight = 600;

  const restore = (name: string, desc: PropertyDescriptor | undefined) => {
    if (desc) Object.defineProperty(g, name, desc);
    else Reflect.deleteProperty(g, name);
  };

  return {
    win,
    doc,
    container,
    canvas,
    rafCallbacks,
    triggerResize(width: number, height: number) {
      roCallback?.([{ contentRect: { width, height } } as ResizeObserverEntry], {} as ResizeObserver);
    },
    stepFrame(ms: number) {
      nowMs = ms;
      const pending = [...rafCallbacks.entries()];
      rafCallbacks.clear();
      for (const [, cb] of pending) cb(ms);
    },
    setNow(ms: number) {
      nowMs = ms;
    },
    exitLockCount: () => unlockCalls,
    cleanup() {
      restore('document', origDoc);
      restore('window', origWin);
      restore('self', origSelf);
      restore('ResizeObserver', origRO);
      restore('HTMLElement', origHTML);
      restore('performance', origPerf);
      restore('requestAnimationFrame', origRaf);
      restore('cancelAnimationFrame', origCaf);
    },
  };
}

test('createPalaceView initializes container, handles ResizeObserver, and disposes listeners/DOM/loop cleanly', () => {
  const env = setupPalaceEnv();
  let origLockCalls = 0;
  const origRequestLock = () => {
    origLockCalls++;
    return Promise.resolve();
  };
  env.canvas.requestPointerLock = origRequestLock;

  try {
    const view = createPalaceView(env.container as unknown as HTMLElement);
    const wrappedLock = env.canvas.requestPointerLock;
    const renderer = (view as unknown as { renderer: THREE.WebGLRenderer }).renderer;
    let rendererDisposed = false;
    const origDispose = renderer.dispose.bind(renderer);
    renderer.dispose = () => {
      rendererDisposed = true;
      origDispose();
    };

    assert.equal(view.loci, LOCI);
    assert.notEqual(wrappedLock, origRequestLock);
    assert.equal(env.container.children.length, 1);
    assert.equal(env.container.children[0], env.canvas as unknown as FakeElement);
    assert.equal(renderer.getPixelRatio(), 2);
    assert.ok(env.rafCallbacks.size > 0, 'animation loop started');
    assert.ok(env.win.listeners.length >= 3);
    assert.ok(env.doc.listeners.length >= 3);
    assert.ok(env.canvas.listeners.some((l) => l.type === 'click'));

    // ResizeObserver updates size for positive dimensions and ignores zero
    env.triggerResize(1280, 720);
    const size = renderer.getSize(new THREE.Vector2());
    assert.equal(size.x, 1280);
    assert.equal(size.y, 720);

    env.triggerResize(0, 0);
    const sizeAfterZero = renderer.getSize(new THREE.Vector2());
    assert.equal(sizeAfterZero.x, 1280);
    assert.equal(sizeAfterZero.y, 720);

    // Triggering pointerlockerror is intercepted via capture listener
    let propagationStopped = false;
    env.doc.dispatch('pointerlockerror', {
      stopImmediatePropagation() {
        propagationStopped = true;
      },
    });
    assert.equal(propagationStopped, true);

    view.dispose();

    // Animation loop stopped, renderer disposed, canvas detached, requestPointerLock restored, listeners removed
    assert.equal(rendererDisposed, true);
    assert.equal(env.rafCallbacks.size, 0);
    assert.equal(env.container.children.length, 0);
    assert.notEqual(env.canvas.requestPointerLock, wrappedLock);
    void env.canvas.requestPointerLock?.();
    assert.equal(origLockCalls, 1);
    assert.equal(env.win.listeners.length, 0);
    assert.equal(env.doc.listeners.length, 0);
    assert.equal(env.canvas.listeners.length, 0);
  } finally {
    env.cleanup();
  }
});

function awaitWithin(p: Promise<void>, label: string, ms = 50): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    p,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Timed out waiting for ${label}`)), ms);
    }),
  ]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

test('glideTo interpolates to target locus, cancels prior glide on supersede, snaps at glideMs=0, and resolves on dispose', async () => {
  const env = setupPalaceEnv();
  const view = createPalaceView(env.container as unknown as HTMLElement);
  const renderer = (view as unknown as { renderer: THREE.WebGLRenderer }).renderer;
  let lastCamera: THREE.Camera | null = null;
  const origRender = renderer.render.bind(renderer);
  renderer.render = (scene, camera) => {
    lastCamera = camera;
    origRender(scene, camera);
  };

  try {
    // 1. Timed cross-room glide (0 -> 20) steps through doorway segments and stays unresolved mid-flight
    let firstResolved = false;
    const p1 = view.glideTo(20).then(() => {
      firstResolved = true;
    });
    env.stepFrame(1300); // 300ms / 600ms = 0.5 -> crosses multi-segment doorway path
    assert.equal(firstResolved, false);
    assert.ok(lastCamera !== null);
    const midX = (lastCamera as THREE.PerspectiveCamera).position.x;
    assert.ok(midX > viewpoint(0)[0] && midX < viewpoint(20)[0]);

    // 2. Superseding glide immediately resolves p1 before p2 finishes
    let secondResolved = false;
    const p2 = view.glideTo(25).then(() => {
      secondResolved = true;
    });
    await awaitWithin(p1, 'superseded glideTo promise');
    assert.equal(firstResolved, true);
    assert.equal(secondResolved, false);

    // Finish p2 and verify camera reaches locus 25 viewpoint
    env.stepFrame(2000);
    await awaitWithin(p2, 'completed glideTo promise');
    assert.equal(secondResolved, true);
    const [vp25x, vp25z] = viewpoint(25);
    assert.ok(Math.abs((lastCamera as THREE.PerspectiveCamera).position.x - vp25x) < 1e-6);
    assert.ok(Math.abs((lastCamera as THREE.PerspectiveCamera).position.z - vp25z) < 1e-6);

    // 3. Instant glide (negative clamps to 0) snaps camera immediately and resolves cleanly
    view.setGlideMs(-100);
    await awaitWithin(view.glideTo(7), 'instant glideTo promise');
    const [vp7x, vp7z] = viewpoint(7);
    assert.ok(Math.abs((lastCamera as THREE.PerspectiveCamera).position.x - vp7x) < 1e-6);
    assert.ok(Math.abs((lastCamera as THREE.PerspectiveCamera).position.z - vp7z) < 1e-6);

    // 4. Pending glide resolves when dispose() is called
    view.setGlideMs(600);
    let disposedResolved = false;
    const pendingOnDispose = view.glideTo(1).then(() => {
      disposedResolved = true;
    });
    view.dispose();
    await awaitWithin(pendingOnDispose, 'disposed glideTo promise');
    assert.equal(disposedResolved, true);
  } finally {
    env.cleanup();
  }
});

test('setFreeWalk, keyboard/drag controls, onLocusClick raycasting, and mood/card helpers behave safely', async () => {
  const env = setupPalaceEnv();
  // First call rejects asynchronously (wrapped requestPointerLock catch), later calls use simulated lock
  let lockAttempt = 0;
  env.canvas.requestPointerLock = () => {
    lockAttempt++;
    if (lockAttempt === 1) return Promise.reject(new Error('Denied'));
    throw new Error('PointerLock blocked');
  };
  const view = createPalaceView(env.container as unknown as HTMLElement);

  try {
    const pickedA: number[] = [];
    const pickedB: number[] = [];
    const unsubA = view.onLocusClick((idx) => pickedA.push(idx));
    const unsubB = view.onLocusClick((idx) => pickedB.push(idx));

    // Aim directly at locus 1 (Mahogany Bookshelf, 2m tall, guidedPitch aimed at y=1.3m)
    view.setGlideMs(0);
    await view.glideTo(1);
    env.stepFrame(1010);

    // Clicking or pressing keys while freeWalk is off does nothing
    env.canvas.dispatch('click', { clientX: 400, clientY: 300 });
    env.win.dispatch('keydown', { code: 'KeyW', target: env.canvas });
    assert.deepEqual(pickedA, []);

    // Enable freeWalk: camera sits in front of locus 1 looking at it
    view.setFreeWalk(true);
    view.setFreeWalk(true); // idempotent second call
    env.stepFrame(1020);

    // Async requestPointerLock rejection triggers simulated lock and raycasts locus 1
    env.canvas.dispatch('click', { clientX: 400, clientY: 300 });
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(pickedA, [1]);
    assert.deepEqual(pickedB, [1]);

    // Editable target keydown is ignored; non-editable keydown moves in next frame
    const inputEl = new FakeElement('input');
    env.win.dispatch('keydown', { code: 'KeyW', target: inputEl });
    env.win.dispatch('keydown', { code: 'KeyW', target: env.canvas });
    env.stepFrame(1050);
    env.win.dispatch('keyup', { code: 'KeyW', target: env.canvas });
    env.win.dispatch('keyup', { code: 'KeyW', target: inputEl });

    // Unsubscribe A only: B keeps receiving clicks, A stops
    unsubA();
    unsubA(); // idempotent unsubscribe
    env.canvas.dispatch('click', { clientX: 400, clientY: 300 });
    assert.deepEqual(pickedA, [1]);
    assert.deepEqual(pickedB, [1, 1]);

    // Drag > 2px suppresses the following click raycast; non-primary button and mismatched id are ignored
    env.canvas.dispatch('pointerdown', { button: 2, pointerId: 9, clientX: 100, clientY: 100 });
    assert.equal(env.canvas.capturedPointer, null);
    env.canvas.dispatch('pointerdown', { button: 0, pointerId: 1, clientX: 100, clientY: 100 });
    env.canvas.dispatch('pointermove', { pointerId: 99, clientX: 200, clientY: 200 });
    env.canvas.dispatch('pointermove', { pointerId: 1, clientX: 120, clientY: 110 });
    env.canvas.dispatch('pointerup', { pointerId: 99 });
    env.canvas.dispatch('pointerup', { pointerId: 1 });
    env.canvas.dispatch('click', { clientX: 400, clientY: 300 });
    assert.deepEqual(pickedB, [1, 1]);

    // Escape in freeWalk unlocks active pointer lock and clears drag
    env.doc.pointerLockElement = env.canvas;
    env.doc.dispatch('pointerlockchange');
    env.win.dispatch('keydown', { code: 'Escape', target: env.canvas });
    assert.ok(env.exitLockCount() >= 1);

    // Blur & hidden visibility clear pointer drag safely
    env.canvas.dispatch('pointerdown', { button: 0, pointerId: 2, clientX: 50, clientY: 50 });
    env.win.dispatch('blur');
    assert.equal(env.canvas.capturedPointer, null);
    env.canvas.dispatch('pointerdown', { button: 0, pointerId: 3, clientX: 50, clientY: 50 });
    env.doc.visibilityState = 'hidden';
    env.doc.dispatch('visibilitychange');
    assert.equal(env.canvas.capturedPointer, null);

    // Out-of-bounds mood/card calls are harmless; valid ones step through animation frame
    view.setLocusMood(-1, 'weak');
    view.setLocusMood(99, 'highlight');
    view.setLocusMood(0, 'highlight');
    view.setLocusMood(1, 'weak');
    view.showCard(-1, 'AS');
    view.showCard(99, 'AS');
    view.showCard(0, 'AS', { opacity: 0.7 });
    view.clearCards();
    env.stepFrame(1100);

    // Disable freeWalk clears state and unlocks
    env.doc.pointerLockElement = env.canvas;
    env.doc.dispatch('pointerlockchange');
    view.setFreeWalk(false);

    const [vp0x, vp0z] = viewpoint(0);
    assert.ok(Number.isFinite(vp0x) && Number.isFinite(vp0z) && EYE_HEIGHT > 0);
    unsubB();
  } finally {
    view.dispose();
    env.cleanup();
  }
});
