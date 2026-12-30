import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, type Page, test } from '@playwright/test';
import { openSettings, startGame } from './menus';

// The installed game and its offline copy (M4-4, ADR-0010 revision): the third web server of
// playwright.config.ts serves a build under a preview prefix, as the PR previews are.
const BASE = '/pr-1/play/2dsample/';
const ORIGIN = 'http://localhost:4175';
const URL_ = `${ORIGIN}${BASE}`;
const SW_FILE = fileURLToPath(new URL('../dist-e2e-pwa/sw.js', import.meta.url));

test.use({ serviceWorkers: 'allow' });

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(URL_);
  await expect(page.locator('body')).toHaveAttribute('data-state', 'ready', { timeout: 20_000 });
  return errors;
}

/** Waits until the page is controlled by the service worker (it claims the page once installed). */
const controlled = (page: Page) =>
  page.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, {
    timeout: 30_000,
  });

test('the service worker is scoped to the game under the prefix and keeps every file', async ({
  page,
}) => {
  const errors = await open(page);
  await controlled(page);
  const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
  expect(scope).toBe(URL_);
  const kept = await page.evaluate(async () => {
    const names = await caches.keys();
    const cache = await caches.open(names.find((n) => n.endsWith('/pr-1/play/2dsample/')) ?? '');
    return (await cache.keys()).map((r) => new URL(r.url).pathname);
  });
  for (const path of ['index.html', 'manifest.json', 'packs/sample/pack.json']) {
    expect(kept).toContain(`${BASE}${path}`);
  }
  expect(kept.some((p) => p.endsWith('.wav'))).toBe(true);
  // The manifest: the pack's name and icons, opened at the game's own directory.
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  expect(href).toBe(`${BASE}manifest.json`);
  const manifest = await (await page.request.get(`${ORIGIN}${href}`)).json();
  expect(manifest).toMatchObject({ name: '2D Retro Sample', start_url: './', scope: './' });
  const icon = await page.request.get(`${URL_}${manifest.icons[0].src}`);
  expect(icon.headers()['content-type']).toBe('image/png');
  // No new version on the first visit.
  await expect(page.locator('.update-notice')).toBeHidden();
  expect(errors).toEqual([]);
});

test('reloads and plays offline', async ({ page, context }) => {
  await open(page);
  await controlled(page);
  await context.setOffline(true);
  try {
    await page.reload();
    await expect(page.locator('body')).toHaveAttribute('data-state', 'ready', { timeout: 20_000 });
    await startGame(page);
    const tick = () => page.evaluate(() => window.__engine?.getStats().tick ?? -1);
    const first = await tick();
    await page.waitForTimeout(300);
    // The game runs, from the kept files only.
    expect(await tick()).toBeGreaterThan(first);
    expect(await page.evaluate(() => window.__engine?.getStats().title)).toBe(false);
  } finally {
    await context.setOffline(false);
  }
});

test('a new version is offered on the title, and taking it reloads into it', async ({ page }) => {
  const original = readFileSync(SW_FILE, 'utf8');
  try {
    await open(page);
    await controlled(page);
    // A new build: the same files, another service worker.
    writeFileSync(SW_FILE, `${original}// next build\n`);
    await page.evaluate(async () => {
      await (await navigator.serviceWorker.ready).update();
    });
    const notice = page.locator('.update-notice');
    await expect(notice).toBeVisible({ timeout: 30_000 });
    // Not during play: it goes away when the game starts, and comes back over the settings.
    await startGame(page);
    await expect(notice).toBeHidden();
    await openSettings(page, 'Open the menu');
    await expect(notice).toBeVisible();
    // Back on the title after a reload: still offered (the new version still waits).
    await page.reload();
    await expect(page.locator('body')).toHaveAttribute('data-state', 'ready', { timeout: 20_000 });
    await expect(notice).toBeVisible({ timeout: 30_000 });
    const before = await page.evaluate(() => performance.timeOrigin);
    await notice.getByRole('button').click();
    await page.waitForFunction((t) => performance.timeOrigin !== t, before, { timeout: 30_000 });
    await expect(page.locator('body')).toHaveAttribute('data-state', 'ready', { timeout: 20_000 });
    const script = await page.evaluate(async () => {
      const r = await navigator.serviceWorker.ready;
      return r.waiting === null && r.active !== null;
    });
    expect(script).toBe(true);
    await expect(notice).toBeHidden();
  } finally {
    writeFileSync(SW_FILE, original);
  }
});
