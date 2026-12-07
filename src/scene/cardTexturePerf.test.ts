import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {
  cardBackTexture,
  cardTexture,
  disposeCardTextures,
  isConstrainedCardDevice,
} from './cardTexture.ts';
import { buildPalaceWorld } from './palaceWorld.ts';

function withBrowserMocks<T>(
  nav: { hardwareConcurrency?: number; deviceMemory?: number; userAgent?: string } | undefined,
  fn: () => Promise<T>,
): Promise<T> {
  const g = globalThis as Record<string, unknown>;
  const old = {
    document: g.document,
    Image: g.Image,
    URL: g.URL,
    navigator: Object.getOwnPropertyDescriptor(g, 'navigator'),
  };

  g.document = {
    createElement: (tag: string) => {
      if (tag === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: () => ({ drawImage() {} }),
        };
      }
      return {};
    },
  };
  g.Image = class {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(_v: string) {
      queueMicrotask(() => this.onload?.());
    }
  };
  g.URL = {
    createObjectURL: () => 'blob:mock-card',
    revokeObjectURL() {},
  };
  Object.defineProperty(g, 'navigator', { configurable: true, value: nav });

  return fn().finally(() => {
    disposeCardTextures();
    g.document = old.document;
    g.Image = old.Image;
    g.URL = old.URL;
    if (old.navigator) Object.defineProperty(g, 'navigator', old.navigator);
  });
}

test('cardTexture and cardBackTexture downscale to 128x179 and anisotropy=1 on low-end mobile devices', async () => {
  await withBrowserMocks({ hardwareConcurrency: 4, deviceMemory: 2, userAgent: 'Android' }, async () => {
    assert.equal(isConstrainedCardDevice(), true);
    const front = await cardTexture('AS', 'classic');
    const back = await cardBackTexture();
    const frontImg = front.image as { width: number; height: number };
    const backImg = back.image as { width: number; height: number };
    assert.equal(frontImg.width, 128);
    assert.equal(frontImg.height, 179);
    assert.equal(front.anisotropy, 1);
    assert.equal(backImg.width, 128);
    assert.equal(backImg.height, 179);
    assert.equal(back.anisotropy, 1);
  });
});

test('cardTexture and cardBackTexture keep 256x358 and anisotropy=8 on desktop devices', async () => {
  await withBrowserMocks({ hardwareConcurrency: 8, deviceMemory: 16, userAgent: 'Mozilla/5.0' }, async () => {
    assert.equal(isConstrainedCardDevice(), false);
    const front = await cardTexture('KH', 'four-colour');
    const back = await cardBackTexture();
    const frontImg = front.image as { width: number; height: number };
    const backImg = back.image as { width: number; height: number };
    assert.equal(frontImg.width, 256);
    assert.equal(frontImg.height, 358);
    assert.equal(front.anisotropy, 8);
    assert.equal(backImg.width, 256);
    assert.equal(backImg.height, 358);
    assert.equal(back.anisotropy, 8);
  });
});

test('buildPalaceWorld shares doorway materials and geometries across all 3 doorways', () => {
  const world = buildPalaceWorld();
  try {
    const meshes: THREE.Mesh[] = [];
    world.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) meshes.push(obj);
    });
    const doorFloors = meshes.filter((m) => Math.abs(m.position.y - 0.005) < 1e-6);
    const doorBeams = meshes.filter((m) => Math.abs(m.position.y - 2.8) < 1e-6);
    const doorPosts = meshes.filter((m) => Math.abs(m.position.y - 1.4) < 1e-6 && m.geometry instanceof THREE.BoxGeometry);

    assert.equal(doorFloors.length, 3);
    assert.equal(doorBeams.length, 3);
    assert.equal(doorPosts.length, 6);
    assert.equal(new Set(doorFloors.map((m) => m.material)).size, 1);
    assert.equal(new Set(doorFloors.map((m) => m.geometry)).size, 1);
    assert.equal(new Set(doorBeams.map((m) => m.material)).size, 1);
    assert.equal(new Set(doorBeams.map((m) => m.geometry)).size, 1);
    assert.equal(new Set(doorPosts.map((m) => m.material)).size, 1);
    assert.equal(new Set(doorPosts.map((m) => m.geometry)).size, 1);
  } finally {
    world.dispose();
  }
});
