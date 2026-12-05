import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

function toPx(value: string, unit: string): number {
  const numeric = Number(value);
  return unit === 'rem' ? numeric * 16 : numeric;
}

function parseRules(css: string): Array<{ selector: string; body: string }> {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules: Array<{ selector: string; body: string }> = [];
  for (const match of clean.matchAll(/([^{}@]+)\{([^}]*)\}/g)) {
    rules.push({ selector: match[1].trim(), body: match[2] });
  }
  return rules;
}

function readDeclPx(body: string, prop: string): number | null {
  const match = body.match(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([0-9.]+)(px|rem)\\b`));
  return match ? toPx(match[1], match[2]) : null;
}

test('base button rule in src/style.css enforces 44px minimum tap target width and height', () => {
  const css = readFileSync(new URL('./style.css', import.meta.url), 'utf8');
  const buttonRules = parseRules(css).filter((rule) =>
    rule.selector.split(',').some((part) => part.trim() === 'button'),
  );
  assert.ok(buttonRules.length > 0, 'expected base button rule in src/style.css');

  let minWidth = 0;
  let minHeight = 0;
  for (const rule of buttonRules) {
    minWidth = readDeclPx(rule.body, 'min-width') ?? minWidth;
    minHeight = readDeclPx(rule.body, 'min-height') ?? minHeight;
  }

  assert.ok(minWidth >= 44, `base button min-width is ${minWidth}px, expected >= 44px`);
  assert.ok(minHeight >= 44, `base button min-height is ${minHeight}px, expected >= 44px`);

  // Verify no rule targeting button or .palace-state button shrinks dimensions below 44px
  for (const rule of parseRules(css)) {
    if (!/\bbutton\b/.test(rule.selector)) continue;
    for (const prop of ['min-width', 'min-height', 'width', 'height']) {
      const px = readDeclPx(rule.body, prop);
      if (px !== null) {
        assert.ok(px >= 44, `${rule.selector} sets ${prop}: ${px}px (< 44px)`);
      }
    }
  }
});

test('Retry button in .palace-state uses native button without inline size override below 44px', () => {
  const mainSrc = readFileSync(new URL('./main.ts', import.meta.url), 'utf8');
  const retryBlock = mainSrc.match(/function showPalaceState[\s\S]*?\n\}/)?.[0] ?? '';
  assert.match(retryBlock, /createElement\(['"]button['"]\)/, 'showPalaceState must render a button element');
  assert.equal(/style\.(?:width|height|minWidth|minHeight)\s*=/.test(retryBlock), false);
});
