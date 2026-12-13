import { expect, type Page, test } from '@playwright/test';
import { startGame } from './menus';

// Saves (M3-5a, ADR-0027): `up` at the save point opens the save window, the game stands still,
// a slot is written; after a reload the title offers "continue", which starts at the save point.

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await expect(page.locator('body')).toHaveAttribute('data-state', 'ready', { timeout: 20_000 });
  await page.waitForFunction(() => window.__engine !== undefined);
  return errors;
}

const stats = (page: Page) => page.evaluate(() => window.__engine?.getStats());

/** Screenshots for the owner's check of the wording (only when MENU_SHOT_DIR is set). */
async function shot(page: Page, name: string) {
  const dir = process.env.MENU_SHOT_DIR;
  if (dir === undefined) return;
  await page.locator('canvas').screenshot({ path: `${dir}/${name}.png` });
}

test.use({ locale: 'ja-JP' });

test('saves at the save point, and continues from it after a reload', async ({ page }) => {
  test.setTimeout(60_000);
  const errors = await open(page);
  // A new game: no save yet, so the title opens on "start".
  expect((await stats(page))?.titleItem).toBe('start');
  await startGame(page);
  // Walk right a little at a time, pressing up, until the save window opens.
  for (let i = 0; i < 80 && (await stats(page))?.slots !== 'save'; i++) {
    await page.keyboard.down('ArrowRight');
    await page.waitForTimeout(40);
    await page.keyboard.up('ArrowRight');
    await page.waitForTimeout(40);
    await page.keyboard.press('ArrowUp');
    await page.waitForTimeout(60);
  }
  expect((await stats(page))?.slots).toBe('save');
  await shot(page, 'save-window');
  // The game stands still while it is open.
  const tick = (await stats(page))?.tick;
  await page.waitForTimeout(300);
  expect((await stats(page))?.tick).toBe(tick);
  // Slot 1 is chosen: saved, with a message, and back to the game.
  await page.keyboard.press('KeyZ');
  await expect.poll(async () => (await stats(page))?.slots).toBeNull();
  expect((await stats(page))?.toast).toBe('セーブ しました');
  await shot(page, 'saved');
  await page.evaluate(() => window.__engine?.settingsSaved());

  // After a reload: "continue" first; it lists the saves, and the first one starts the game.
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-state', 'ready', { timeout: 20_000 });
  await page.waitForFunction(() => window.__engine?.getStats().title === true);
  expect((await stats(page))?.titleItem).toBe('continue');
  await shot(page, 'title-continue');
  await page.keyboard.press('KeyZ');
  await expect.poll(async () => (await stats(page))?.slots).toBe('load');
  await shot(page, 'load-window');
  await page.keyboard.press('KeyZ');
  await expect.poll(async () => (await stats(page))?.title).toBe(false);
  expect((await stats(page))?.room).toBe('hub');
  // It starts on the save point: `up` opens the save window at once.
  await page.waitForTimeout(200);
  await page.keyboard.press('ArrowUp');
  await expect.poll(async () => (await stats(page))?.slots).toBe('save');
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await stats(page))?.slots).toBeNull();
  expect(errors).toEqual([]);
});
