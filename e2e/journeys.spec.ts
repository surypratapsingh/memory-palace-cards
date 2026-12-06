import { test, expect } from './fixtures.ts';
import { completeOnboarding, memorizeAll, readCard, readSave, typeCard } from './helpers.ts';
import type { Page } from '@playwright/test';

const VIEWPORTS = [
  { name: 'phone 375x812', width: 375, height: 812 },
  { name: 'desktop 1280x800', width: 1280, height: 800 },
];

async function expectNoHorizontalOverflow(page: Page, screen: string): Promise<void> {
  const o = await page.evaluate(() => ({
    doc: document.documentElement.scrollWidth - window.innerWidth,
    body: document.body.scrollWidth - window.innerWidth,
  }));
  expect(o.doc, `${screen}: document overflows horizontally`).toBeLessThanOrEqual(0);
  expect(o.body, `${screen}: body overflows horizontally`).toBeLessThanOrEqual(0);
}

for (const vp of VIEWPORTS) {
  test.describe(vp.name, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test('onboarding: Watch three cards, then home', async ({ page }) => {
      await page.goto('/');
      await expect(page.getByRole('button', { name: 'Watch three cards' })).toBeVisible();
      await expectNoHorizontalOverflow(page, 'onboarding');
      await completeOnboarding(page);
      await expectNoHorizontalOverflow(page, 'home after onboarding');
      expect((await readSave(page)).drills.length).toBe(1);
    });

    test('onboarding: I know the method skips to home', async ({ page }) => {
      await page.goto('/');
      await page.getByRole('button', { name: 'I know the method' }).click();
      await expect(page.getByRole('button', { name: 'Start First Drill' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Start First Drill' })).toBeVisible();
    });

    test('memorize then drill round, no overflow on any drill screen', async ({ page }) => {
      await page.goto('/');
      await page.getByRole('button', { name: 'I know the method' }).click();
      await page.getByRole('button', { name: 'Start First Drill' }).click();
      await expect(page.getByRole('button', { name: 'Start Memorizing' })).toBeVisible();
      await expectNoHorizontalOverflow(page, 'drill ready');
      await page.getByRole('button', { name: 'Start Memorizing' }).click();
      await readCard(page, 'Locus 1 / 3:');
      await expectNoHorizontalOverflow(page, 'memorize');
      const cards = await memorizeAll(page, 3);
      await expect.poll(() => page.locator('body').innerText(), { timeout: 15_000 }).toContain('Recall');
      await expectNoHorizontalOverflow(page, 'recall');
      for (const card of cards) await typeCard(page, card);
      await expect(page.getByText('Perfect Drill!')).toBeVisible();
      await expectNoHorizontalOverflow(page, 'results');
      await page.getByRole('button', { name: /Back to Palace/ }).click();
      await expect(page.getByRole('button', { name: /Settings/ })).toBeVisible();
      expect((await readSave(page)).drills.length).toBe(1);
    });

    for (const [key, quits] of [['Enter', true], ['Escape', false]] as const) {
      test(`quit dialog: ${key} ${quits ? 'quits' : 'keeps drilling'}`, async ({ page }) => {
        await page.goto('/');
        await page.getByRole('button', { name: 'I know the method' }).click();
        await page.getByRole('button', { name: 'Start First Drill' }).click();
        await page.getByRole('button', { name: 'Start Memorizing' }).click();
        await readCard(page, 'Locus 1 / 3:');
        await page.keyboard.press('Escape');
        await expect(page.getByText('Quit Drill?')).toBeVisible();
        await expectNoHorizontalOverflow(page, 'quit dialog');
        await page.keyboard.press(key);
        await expect(page.getByText('Quit Drill?')).toHaveCount(0);
        if (quits) {
          await expect(page.getByRole('button', { name: /Settings/ })).toBeVisible();
        } else {
          await expect(page.locator('body')).toContainText('Locus 1 / 3');
        }
        expect((await readSave(page)) ?? { drills: [] }).toMatchObject({ drills: [] });
      });
    }

    test('settings toggles survive reload; settings screen has no overflow', async ({ page }) => {
      await completeOnboarding(page);
      await page.getByRole('button', { name: /Settings/ }).click();
      await expectNoHorizontalOverflow(page, 'settings');
      await page.getByLabel('Instant', { exact: true }).check();
      await page.getByLabel('Colour-blind-safe colours', { exact: false }).check();
      await page.getByLabel('Sound', { exact: true }).uncheck();
      await page.getByRole('button', { name: 'Back', exact: true }).click();
      await page.reload();
      await page.getByRole('button', { name: /Settings/ }).click();
      await expect(page.getByLabel('Instant', { exact: true })).toBeChecked();
      await expect(page.getByLabel('Colour-blind-safe colours', { exact: false })).toBeChecked();
      await expect(page.getByLabel('Sound', { exact: true })).not.toBeChecked();
    });

    test('home and shadow walk have no overflow', async ({ page }) => {
      await completeOnboarding(page);
      await expectNoHorizontalOverflow(page, 'home');
      await page.getByRole('button', { name: 'Shadow Walk' }).click();
      await expect(page.getByRole('button', { name: /Exit/ })).toBeVisible();
      await expectNoHorizontalOverflow(page, 'shadow walk');
      await page.getByRole('button', { name: /Exit/ }).click();
      await expect(page.getByRole('button', { name: /Settings/ })).toBeVisible();
    });
  });
}
