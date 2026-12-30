import { expect, test } from '@playwright/test';
import { OTHER_PACK_ID, OTHER_PACK_NAME } from './make-other-pack';

// A build made with PACK_DIR (M4-2, ADR-0032): the second web server of playwright.config.ts
// serves the app built from another pack (the sample under another id and name).
const OTHER = 'http://localhost:4174/';

test('a build from PACK_DIR loads that pack, from packs/<id>/', async ({ page }) => {
  const requested: string[] = [];
  page.on('request', (request) => requested.push(new URL(request.url()).pathname));
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(OTHER);
  await expect(page.locator('body')).toHaveAttribute('data-state', 'ready', { timeout: 20_000 });
  await expect(page).toHaveTitle(new RegExp(`^${OTHER_PACK_NAME}`));
  const packFiles = requested.filter((path) => path.startsWith('/packs/'));
  expect(packFiles).toContain(`/packs/${OTHER_PACK_ID}/pack.json`);
  expect(packFiles.every((path) => path.startsWith(`/packs/${OTHER_PACK_ID}/`))).toBe(true);
  // Not in the build: `vite preview` answers a missing file with the page itself.
  const analysis = await page.request.get(`${OTHER}packs/${OTHER_PACK_ID}/data/analysis.json`);
  expect(analysis.headers()['content-type']).toContain('text/html');
  expect(errors).toEqual([]);
});
