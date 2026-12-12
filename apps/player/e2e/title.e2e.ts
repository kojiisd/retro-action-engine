import { devices, expect, type Page, test } from '@playwright/test';
import { actionMask } from '@retro-action-engine/core';

// The title screen (M3-7, ADR-0023): the page opens on it, the game behind it stands still, and
// "start" begins the game with the keyboard, a gamepad and the touch pad. "Settings" opens the
// settings, which close back to the title.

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
const titleOpen = async (page: Page) => (await stats(page))?.title;

/** Screenshots for the owner's check of the look (only when MENU_SHOT_DIR is set). */
async function shot(page: Page, name: string) {
  const dir = process.env.MENU_SHOT_DIR;
  if (dir === undefined) return;
  await page.locator('canvas').screenshot({ path: `${dir}/${name}.png` });
}

/** Nothing held in any tick of the live input since the game started. */
async function heldSinceStart(page: Page): Promise<number> {
  let held = 0;
  for (const [, h] of (await page.evaluate(() => window.__engine?.recording().frames)) ?? []) {
    held |= h;
  }
  return held;
}

test.describe('keyboard', () => {
  test.use({ locale: 'ja-JP' });

  test('opens on the title, which stops the game, names the page and starts with Z', async ({
    page,
  }) => {
    const errors = await open(page);
    await expect.poll(() => titleOpen(page)).toBe(true);
    await expect(page).toHaveTitle(/^2D Retro Sample/);
    // No time passes behind the title.
    const tick = (await stats(page))?.tick;
    await page.waitForTimeout(300);
    expect((await stats(page))?.tick).toBe(tick);
    await shot(page, 'title-ja');

    // Settings, and back to the title with Esc.
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('KeyZ');
    const dialog = page.getByRole('dialog', { name: '設定' });
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    expect(await titleOpen(page)).toBe(true);
    // The gear opens the settings too, not the game menu.
    await page.getByRole('button', { name: 'メニューを開く' }).click();
    await expect(dialog).toBeVisible();
    expect((await stats(page))?.menu).toBeNull();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    // Up to "start", and Z begins a new game at the entry; the Z that started it does not jump.
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('KeyZ');
    await expect.poll(() => titleOpen(page)).toBe(false);
    await expect.poll(async () => (await stats(page))?.tick ?? 0).toBeGreaterThan(30);
    expect((await stats(page))?.room).toBe('hub');
    expect(await heldSinceStart(page)).toBe(0);
    // The game plays: right moves.
    await page.keyboard.down('ArrowRight');
    await page.waitForTimeout(200);
    await page.keyboard.up('ArrowRight');
    expect((await heldSinceStart(page)) & actionMask('right')).toBe(actionMask('right'));
    expect(errors).toEqual([]);
  });
});

test.describe('gamepad', () => {
  test.use({ locale: 'en-US' });

  test('moves with the d-pad and starts with A', async ({ page }) => {
    await page.addInitScript(() => {
      const buttons = Array.from({ length: 17 }, () => ({ pressed: false, value: 0 }));
      const pad = {
        index: 0,
        id: 'Test pad (STANDARD GAMEPAD)',
        connected: true,
        mapping: 'standard',
        buttons,
        axes: [0, 0, 0, 0],
        timestamp: 0,
      };
      (window as unknown as { __pad: (b: number, down: boolean) => void }).__pad = (b, down) => {
        (buttons[b] as { pressed: boolean }).pressed = down;
      };
      Object.defineProperty(navigator, 'getGamepads', { value: () => [pad, null, null, null] });
    });
    const errors = await open(page);
    const press = async (button: number) => {
      await page.evaluate(
        (b) => (window as unknown as { __pad: (b: number, d: boolean) => void }).__pad(b, true),
        button,
      );
      await page.waitForTimeout(120);
      await page.evaluate(
        (b) => (window as unknown as { __pad: (b: number, d: boolean) => void }).__pad(b, false),
        button,
      );
      await page.waitForTimeout(120);
    };
    await expect.poll(() => titleOpen(page)).toBe(true);
    await shot(page, 'title-en');
    // Down and down again wraps round to "start".
    await press(13);
    await press(13);
    await press(0);
    await expect.poll(() => titleOpen(page)).toBe(false);
    expect(await page.getByRole('dialog').count()).toBe(0);
    expect(await heldSinceStart(page)).toBe(0);
    expect(errors).toEqual([]);
  });
});

test.describe('touch', () => {
  const { defaultBrowserType: _browser, ...phone } = devices[
    'Pixel 7 landscape'
  ] as (typeof devices)[string];
  test.use({ ...phone, locale: 'ja-JP' });

  test('starts with the jump button', async ({ page, context }) => {
    const errors = await open(page);
    await expect.poll(() => titleOpen(page)).toBe(true);
    const cdp = await context.newCDPSession(page);
    const b = await page.locator('.touch-button[data-action="jump"]').boundingBox();
    if (b === null) throw new Error('the jump button is not shown');
    const p = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ ...p, id: 1 }],
    });
    await page.waitForTimeout(120);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(() => titleOpen(page)).toBe(false);
    await page.waitForTimeout(200);
    expect(await heldSinceStart(page)).toBe(0);
    expect(errors).toEqual([]);
  });
});
