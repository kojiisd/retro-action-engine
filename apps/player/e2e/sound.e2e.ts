import { expect, type Page, test } from '@playwright/test';
import { closeGameMenu, openSettings, startGame } from './menus';

// M4-3 (ADR-0033): the pack's sounds load, and the settings have the three volumes, kept across
// a reload. Whether a sound is heard is checked by ear (and on devices in M4-5).

test.use({ locale: 'en-US' });

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await expect(page.locator('body')).toHaveAttribute('data-state', 'ready', { timeout: 20_000 });
  await page.waitForFunction(() => window.__engine !== undefined);
  await startGame(page);
  return errors;
}

test('loads the sounds, and keeps the volumes set in the settings', async ({ page }) => {
  const sounds: Array<{ url: string; status: number }> = [];
  page.on('response', (r) => {
    if (r.url().endsWith('.wav')) sounds.push({ url: r.url(), status: r.status() });
  });
  const errors = await open(page);
  expect(sounds.length).toBeGreaterThan(0);
  expect(sounds.filter((s) => s.status !== 200)).toEqual([]);
  expect(sounds.some((s) => s.url.endsWith('/packs/sample/audio/bgm/hub.wav'))).toBe(true);

  await openSettings(page, 'Open the menu');
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(dialog.getByRole('heading', { name: 'Sound' })).toBeVisible();
  const master = dialog.getByRole('slider', { name: 'Master' });
  await expect(master).toHaveValue('8');
  await expect(dialog.getByRole('slider', { name: 'Music' })).toHaveValue('6');
  await expect(dialog.getByRole('slider', { name: 'Effects' })).toHaveValue('8');
  await master.fill('0');
  await page.getByRole('button', { name: 'Close' }).click();
  await closeGameMenu(page);

  // Saving is asynchronous: let it finish before the page goes away.
  await page.evaluate(() => window.__engine?.settingsSaved());
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-state', 'ready', { timeout: 20_000 });
  await page.waitForFunction(() => window.__engine !== undefined);
  await startGame(page);
  await openSettings(page, 'Open the menu');
  await expect(dialog.getByRole('slider', { name: 'Master' })).toHaveValue('0');
  expect(errors).toEqual([]);
});
