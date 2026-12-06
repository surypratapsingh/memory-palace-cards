import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';
import * as THREE from 'three';
import { disposeTextures, isConstrainedTextureDevice, scaleUVs, texturesFor } from './textures.ts';

afterEach(() => {
  disposeTextures();
});

test('isConstrainedTextureDevice detects low memory, low core count, and mobile UAs', () => {
  assert.equal(isConstrainedTextureDevice({ hardwareConcurrency: 8, deviceMemory: 8, userAgent: 'Desktop' }), false);
  assert.equal(isConstrainedTextureDevice({ hardwareConcurrency: 4, deviceMemory: 8, userAgent: 'Desktop' }), true);
  assert.equal(isConstrainedTextureDevice({ hardwareConcurrency: 8, deviceMemory: 4, userAgent: 'Desktop' }), true);
  assert.equal(isConstrainedTextureDevice({ hardwareConcurrency: 8, deviceMemory: 8, userAgent: 'Mozilla/5.0 (Linux; Android 13)' }), true);
});

test('texturesFor scales down to 256x256 and anisotropy=1 on constrained devices, saving 75% pixel memory', () => {
  const g = globalThis as Record<string, unknown>;
  const origDesc = Object.getOwnPropertyDescriptor(g, 'navigator');
  Object.defineProperty(g, 'navigator', {
    configurable: true,
    value: { hardwareConcurrency: 4, deviceMemory: 2, userAgent: 'Android' },
  });
  try {
    const tex = texturesFor('library-floor');
    assert.equal(tex.map.image.width, 256);
    assert.equal(tex.map.image.height, 256);
    assert.equal(tex.bumpMap.image.width, 256);
    assert.equal(tex.map.anisotropy, 1);
    assert.equal(tex.bumpMap.anisotropy, 1);
    assert.equal(tex.map.image.data.length, 256 * 256 * 4);
  } finally {
    if (origDesc) {
      Object.defineProperty(g, 'navigator', origDesc);
    }
  }
});

test('texturesFor supports explicit size/anisotropy overrides and scaleUVs handles geometry without UVs', () => {
  const low = texturesFor('kitchen-floor', { size: 256, anisotropy: 1 });
  const high = texturesFor('kitchen-floor', { size: 512, anisotropy: 4 });
  assert.notEqual(low, high);
  assert.equal(low.map.image.width, 256);
  assert.equal(high.map.image.width, 512);

  const emptyGeom = new THREE.BufferGeometry();
  assert.doesNotThrow(() => scaleUVs(emptyGeom, 4, 2, 1));
  emptyGeom.dispose();
});
