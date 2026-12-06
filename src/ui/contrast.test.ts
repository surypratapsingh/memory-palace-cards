import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');

function token(name: string): string {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`--${escaped}\\s*:\\s*(#[0-9a-fA-F]{6})\\s*;`));
  assert.ok(match, `CSS token --${name} must be defined as a six-digit hex colour`);
  return match[1];
}

function expandHex(hex: string): string {
  return hex.length === 4
    ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`
    : hex;
}

function rgb(hex: string): [number, number, number] {
  const full = expandHex(hex);
  const [r, g, b] = full.slice(1).match(/.{2}/g)!.map((part) => parseInt(part, 16));
  return [r, g, b];
}

function blend(fgHex: string, bgHex: string, alpha: number): string {
  const [fr, fg, fb] = rgb(fgHex);
  const [br, bg, bb] = rgb(bgHex);
  const mix = (f: number, b: number) =>
    Math.round(f * alpha + b * (1 - alpha)).toString(16).padStart(2, '0');
  return `#${mix(fr, br)}${mix(fg, bg)}${mix(fb, bb)}`;
}

function luminance(hex: string): number {
  const channels = rgb(hex).map((part) => part / 255);
  const [red, green, blue] = channels.map((channel) =>
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(first: string, second: string): number {
  const values = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

function ruleBlock(source: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = source.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  assert.ok(match, `Missing CSS rule for ${selector}`);
  return match[1];
}

function propHex(block: string, prop: string): string {
  const match = block.match(new RegExp(`(?:^|[;\\s])${prop}\\s*:\\s*([^;]+);`));
  assert.ok(match, `Missing ${prop} in rule`);
  const hex = match[1].match(/#[0-9a-fA-F]{3,6}/);
  assert.ok(hex, `Missing hex color in ${prop}: ${match[1]}`);
  return hex[0];
}

function propOpacity(block: string): number {
  const match = block.match(/opacity\s*:\s*([0-9.]+)\s*;/);
  return match ? Number(match[1]) : 1;
}

test('required CSS token pairs meet WCAG AA contrast', () => {
  const pairs = [
    ['text', 'bg'],
    ['text', 'panel'],
    ['muted', 'panel'],
    ['accent', 'panel'],
    ['danger', 'panel'],
  ] as const;
  for (const [foreground, background] of pairs) {
    const ratio = contrast(token(foreground), token(background));
    assert.ok(ratio >= 4.5, `--${foreground} on --${background} has contrast ${ratio.toFixed(2)}, expected >= 4.5`);
  }
});

test('#dd1111 on white meets WCAG AA contrast', () => {
  assert.ok(contrast('#dd1111', '#ffffff') >= 4.5);
});

test('primary action buttons, map room labels, and locked ladder items meet WCAG AA contrast', () => {
  const drillCss = readFileSync(new URL('./drill.css', import.meta.url), 'utf8');
  const onboardingCss = readFileSync(new URL('./onboarding.css', import.meta.url), 'utf8');
  const palaceMapCss = readFileSync(new URL('./palaceMap.css', import.meta.url), 'utf8');
  const homeCss = readFileSync(new URL('./home.css', import.meta.url), 'utf8');

  const drillPrimary = ruleBlock(drillCss, '.drill-btn.primary');
  const drillRatio = contrast(propHex(drillPrimary, 'color'), propHex(drillPrimary, 'background'));
  assert.ok(drillRatio >= 4.5, `.drill-btn.primary contrast ${drillRatio.toFixed(2)} < 4.5`);

  const onboardingBtn = ruleBlock(onboardingCss, '.onboarding-btn');
  const onboardingRatio = contrast(propHex(onboardingBtn, 'color'), propHex(onboardingBtn, 'background'));
  assert.ok(onboardingRatio >= 4.5, `.onboarding-btn contrast ${onboardingRatio.toFixed(2)} < 4.5`);

  const mapRoom = ruleBlock(palaceMapCss, '.map-room');
  const mapLabel = ruleBlock(palaceMapCss, '.map-room-label');
  const mapBg = propHex(mapRoom, 'fill');
  const mapFg = blend(propHex(mapLabel, 'fill'), mapBg, propOpacity(mapLabel));
  const mapRatio = contrast(mapFg, mapBg);
  assert.ok(mapRatio >= 4.5, `.map-room-label contrast ${mapRatio.toFixed(2)} < 4.5`);

  const locked = ruleBlock(homeCss, '.ladder-item.locked');
  const lockedFg = blend(token('muted'), token('bg'), propOpacity(locked));
  const lockedRatio = contrast(lockedFg, token('bg'));
  assert.ok(lockedRatio >= 4.5, `.ladder-item.locked muted text contrast ${lockedRatio.toFixed(2)} < 4.5`);
});
