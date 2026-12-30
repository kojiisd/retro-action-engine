import { defineConfig, devices } from '@playwright/test';

// Browser smoke and Determinism (c) (ADR-0012). The app is built with the test hooks
// (VITE_E2E_HOOKS=1, never in deploy builds) and served by `vite preview`.
const PORT = 4173;
/** The build from another pack (e2e/other-pack.e2e.ts). */
const OTHER_PORT = 4174;
/** A build under a preview prefix, with its service worker (e2e/pwa.e2e.ts). */
const PWA_PORT = 4175;
const PWA_BASE = '/pr-1/play/2dsample/';

export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.e2e.ts',
  timeout: 60_000,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  reporter: process.env.CI ? 'list' : 'line',
  use: {
    baseURL: `http://localhost:${PORT}/`,
    trace: 'off',
    // Most tests swap pack files with page.route and reload; a service worker would answer
    // those from its cache. e2e/pwa.e2e.ts allows it.
    serviceWorkers: 'block',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      // A separate output directory: a build with the hooks never lands in dist/.
      command: `pnpm exec vite build --outDir dist-e2e && pnpm exec vite preview --outDir dist-e2e --port ${PORT} --strictPort`,
      url: `http://localhost:${PORT}/`,
      env: { VITE_E2E_HOOKS: '1', VITE_BASE: '/' },
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      // The app built from another pack with PACK_DIR (ADR-0032; e2e/other-pack.e2e.ts).
      command: `node e2e/make-other-pack.ts && pnpm exec vite build --outDir dist-e2e-pack && pnpm exec vite preview --outDir dist-e2e-pack --port ${OTHER_PORT} --strictPort`,
      url: `http://localhost:${OTHER_PORT}/`,
      env: { VITE_BASE: '/', PACK_DIR: 'apps/player/e2e-pack' },
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      // Built as a PR preview is (ADR-0014): under /pr-<n>/play/<slug>/ (e2e/pwa.e2e.ts).
      command: `pnpm exec vite build --outDir dist-e2e-pwa && pnpm exec vite preview --outDir dist-e2e-pwa --port ${PWA_PORT} --strictPort`,
      url: `http://localhost:${PWA_PORT}${PWA_BASE}`,
      env: { VITE_E2E_HOOKS: '1', VITE_BASE: PWA_BASE },
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
