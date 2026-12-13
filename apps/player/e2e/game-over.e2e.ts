import { expect, type Page, test } from '@playwright/test';
import { startGame } from './menus';

// Game over (M3-5b, ADR-0028). The sample pack never ends (all down: back at the save point),
// so these tests serve its rules.json with `onDeath: "gameOver"` and water that empties the HP
// at once: the first touch of the water ends the game, after the going-down effect.

type Json = Record<string, unknown>;

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/data/rules.json', async (route) => {
    const response = await route.fetch();
    const rules = (await response.json()) as Json & { hp: Json; hazards: Record<string, Json> };
    rules.hp = { ...rules.hp, onDeath: 'gameOver' };
    for (const [id, hazard] of Object.entries(rules.hazards)) {
      rules.hazards[id] = { ...hazard, damage: 100_000, intervalTicks: 1, byTag: [] };
    }
    await route.fulfill({ response, json: rules });
  });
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

/**
 * Walks right, hopping over the step, until the active character's HP is gone in the water;
 * then lets go of everything (the window comes after the going-down effect, so no hop can fall
 * on it) and waits for the window.
 */
async function walkIntoWater(page: Page) {
  await page.keyboard.down('ArrowRight');
  for (let i = 0; i < 100; i++) {
    const party = (await stats(page))?.party ?? [];
    if (party.some((m) => m.hp === 0)) break;
    await page.keyboard.press('Space');
    await page.waitForTimeout(250);
  }
  await page.keyboard.up('ArrowRight');
  await expect.poll(async () => (await stats(page))?.gameOver, { timeout: 10_000 }).not.toBeNull();
}

test.describe('game over (ADR-0028)', () => {
  test.use({ locale: 'ja-JP' });

  test('stops the game and goes back to the title without a save', async ({ page }) => {
    test.setTimeout(60_000);
    const errors = await open(page);
    await startGame(page);
    await walkIntoWater(page);
    // No save yet: only "to the title".
    expect((await stats(page))?.gameOver).toBe('title');
    await shot(page, 'game-over-title');
    // The game stands still, whatever is pressed (cancel does not close the window).
    const tick = (await stats(page))?.tick;
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('KeyX');
    await page.waitForTimeout(300);
    expect(await stats(page)).toMatchObject({ tick, gameOver: 'title' });
    await page.keyboard.press('KeyZ');
    await expect.poll(async () => (await stats(page))?.title).toBe(true);
    expect((await stats(page))?.gameOver).toBeNull();
    // A new game from the title starts with everyone alive.
    await startGame(page);
    expect((await stats(page))?.party.every((m) => m.alive)).toBe(true);
    expect(errors).toEqual([]);
  });

  test('continues from a save, and the load window goes back to it on cancel', async ({ page }) => {
    test.setTimeout(90_000);
    const errors = await open(page);
    await startGame(page);
    // Save at the save point on the way (as in save.e2e.ts): `up` until the save window opens.
    for (let i = 0; i < 80 && (await stats(page))?.slots !== 'save'; i++) {
      await page.keyboard.down('ArrowRight');
      await page.waitForTimeout(40);
      await page.keyboard.up('ArrowRight');
      await page.waitForTimeout(40);
      await page.keyboard.press('ArrowUp');
      await page.waitForTimeout(60);
    }
    expect((await stats(page))?.slots).toBe('save');
    await page.keyboard.press('KeyZ');
    await expect.poll(async () => (await stats(page))?.slots).toBeNull();
    await walkIntoWater(page);
    expect((await stats(page))?.gameOver).toBe('continue');
    await shot(page, 'game-over');
    // The load window, then cancel: back to the game over window.
    await page.keyboard.press('KeyZ');
    await expect.poll(async () => (await stats(page))?.slots).toBe('load');
    await page.keyboard.press('KeyX');
    await expect.poll(async () => (await stats(page))?.slots).toBeNull();
    expect((await stats(page))?.gameOver).toBe('continue');
    // Again, and slot 1: the game goes on from the save point, everyone alive.
    await page.keyboard.press('KeyZ');
    await expect.poll(async () => (await stats(page))?.slots).toBe('load');
    await page.keyboard.press('KeyZ');
    await expect.poll(async () => (await stats(page))?.gameOver).toBeNull();
    expect(await stats(page)).toMatchObject({ title: false, slots: null, room: 'hub' });
    expect((await stats(page))?.party.every((m) => m.alive)).toBe(true);
    const tick = (await stats(page))?.tick ?? 0;
    await expect.poll(async () => (await stats(page))?.tick ?? 0).toBeGreaterThan(tick);
    expect(errors).toEqual([]);
  });
});

test.describe('game over in English (ADR-0028)', () => {
  test.use({ locale: 'en-US' });

  test('shows the English window', async ({ page }) => {
    test.setTimeout(60_000);
    const errors = await open(page);
    await startGame(page);
    await walkIntoWater(page);
    expect((await stats(page))?.gameOver).toBe('title');
    await shot(page, 'game-over-en');
    expect(errors).toEqual([]);
  });
});
