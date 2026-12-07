import * as THREE from 'three';
import type { CardId } from '../types.ts';
import { cardBackSvg, cardSvg, type CardTheme } from '../ui/cardArt.ts';

const DESKTOP_TEX_W = 256;
const DESKTOP_TEX_H = 358;
const LOW_END_TEX_W = 128;
const LOW_END_TEX_H = 179;

export function isConstrainedCardDevice(): boolean {
  const nav = (globalThis as {
    navigator?: { hardwareConcurrency?: number; deviceMemory?: number; userAgent?: string };
  }).navigator;
  if (!nav) return false;
  if (typeof nav.deviceMemory === 'number' && nav.deviceMemory > 0 && nav.deviceMemory <= 4) {
    return true;
  }
  if (typeof nav.hardwareConcurrency === 'number' && nav.hardwareConcurrency > 0 && nav.hardwareConcurrency <= 4) {
    return true;
  }
  return typeof nav.userAgent === 'string' && /Android|iPhone|iPad|iPod|Mobile/i.test(nav.userAgent);
}

function cardTextureProfile(): { width: number; height: number; anisotropy: number } {
  return isConstrainedCardDevice()
    ? { width: LOW_END_TEX_W, height: LOW_END_TEX_H, anisotropy: 1 }
    : { width: DESKTOP_TEX_W, height: DESKTOP_TEX_H, anisotropy: 8 };
}

const promiseCache = new Map<string, Promise<THREE.Texture>>();
const textureCache = new Set<THREE.Texture>();
const textureReferences = new Map<THREE.Texture, number>();
const textureKeys = new Map<THREE.Texture, string>();
const activeBlobUrls = new Set<string>();
let generation = 0;

function renderSvgToTexture(
  svgMarkup: string,
  cacheKey: string,
  profile: { width: number; height: number; anisotropy: number },
): Promise<THREE.Texture> {
  const existing = promiseCache.get(cacheKey);
  if (existing) {
    return existing;
  }

  const callGen = generation;
  const promise = new Promise<THREE.Texture>((resolve, reject) => {
    const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    activeBlobUrls.add(url);

    const img = new Image();
    img.onload = () => {
      if (activeBlobUrls.has(url)) {
        URL.revokeObjectURL(url);
        activeBlobUrls.delete(url);
      }

      const canvas = document.createElement('canvas');
      canvas.width = profile.width;
      canvas.height = profile.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        promiseCache.delete(cacheKey);
        reject(new Error('Failed to acquire 2D canvas context for card texture'));
        return;
      }

      ctx.drawImage(img, 0, 0, profile.width, profile.height);
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = profile.anisotropy;
      texture.generateMipmaps = true;
      texture.needsUpdate = true;

      if (callGen !== generation) {
        texture.dispose();
        reject(new Error('Card texture was disposed before loading completed'));
        return;
      }
      textureCache.add(texture);
      textureKeys.set(texture, cacheKey);
      resolve(texture);
    };

    img.onerror = () => {
      if (activeBlobUrls.has(url)) {
        URL.revokeObjectURL(url);
        activeBlobUrls.delete(url);
      }
      promiseCache.delete(cacheKey);
      reject(new Error(`Failed to decode SVG image for ${cacheKey}`));
    };

    img.src = url;
  });

  promiseCache.set(cacheKey, promise);
  return promise;
}

export function cardTexture(id: CardId, theme: CardTheme = 'classic'): Promise<THREE.Texture> {
  const profile = cardTextureProfile();
  const key = `card:${id}:${theme}:${profile.width}`;
  return renderSvgToTexture(cardSvg(id, { theme, width: profile.width }), key, profile).then((texture) => {
    textureReferences.set(texture, (textureReferences.get(texture) ?? 0) + 1);
    return texture;
  });
}

export function releaseCardTexture(texture: THREE.Texture): void {
  const references = textureReferences.get(texture);
  if (references === undefined) return;    if (references > 1) {
      textureReferences.set(texture, references - 1);
      return;
    }
    textureReferences.delete(texture);
  textureCache.delete(texture);
  const key = textureKeys.get(texture);
  textureKeys.delete(texture);
  if (key) promiseCache.delete(key);
  texture.dispose();
}

export function cardBackTexture(): Promise<THREE.Texture> {
  const profile = cardTextureProfile();
  return renderSvgToTexture(cardBackSvg({ width: profile.width }), `back:${profile.width}`, profile);
}

export function disposeCardTextures(): void {
  generation++;
  promiseCache.clear();

  for (const tex of textureCache) {
    tex.dispose();
  }
  textureCache.clear();
  textureReferences.clear();
  textureKeys.clear();

  for (const url of activeBlobUrls) {
    URL.revokeObjectURL(url);
  }
  activeBlobUrls.clear();
}