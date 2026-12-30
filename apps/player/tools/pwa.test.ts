import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import {
  appHeadTags,
  type PrecacheEntry,
  pngSize,
  precacheList,
  serviceWorkerSource,
  webManifest,
} from './pwa';

const SCOPE = 'https://example.test/play/game/';
const bytes = (text: string) => new TextEncoder().encode(text);
const sha = (text: string) => createHash('sha256').update(text).digest('hex');

/** A cache like the browser's: keys are full URLs, queries included. */
class FakeCache {
  readonly entries = new Map<string, Response>();
  async match(key: string | Request) {
    const url = typeof key === 'string' ? key : key.url;
    return this.entries.get(url)?.clone();
  }
  async put(key: string, response: Response) {
    this.entries.set(key, response);
  }
  async keys() {
    return [...this.entries.keys()].map((url) => new Request(url));
  }
  async delete(key: Request) {
    return this.entries.delete(key.url);
  }
}

/**
 * Runs the generated service worker against fakes of the browser's worker globals: one shared
 * cache, a server that answers from `site`, and the listeners the worker adds.
 */
function worker(
  entries: readonly PrecacheEntry[],
  site: Record<string, string>,
  cache = new FakeCache(),
) {
  const listeners = new Map<string, (event: unknown) => void>();
  const fetched: string[] = [];
  let skipped = 0;
  let claimed = 0;
  const self = {
    registration: { scope: SCOPE },
    addEventListener: (type: string, listener: (event: unknown) => void) => {
      listeners.set(type, listener);
    },
    skipWaiting: () => {
      skipped++;
    },
    clients: {
      claim: async () => {
        claimed++;
      },
    },
  };
  const fetchSite = async (input: string | Request) => {
    const url = typeof input === 'string' ? input : input.url;
    fetched.push(url);
    const body = site[url.slice(SCOPE.length).split('?')[0] ?? ''];
    return body === undefined
      ? new Response('missing', { status: 404 })
      : new Response(body, { headers: { 'content-type': 'text/plain' } });
  };
  runInNewContext(serviceWorkerSource(entries), {
    self,
    caches: { open: async () => cache },
    fetch: fetchSite,
    crypto,
    URL,
    Response,
    Map,
    Set,
    Array,
    Uint8Array,
    Error,
  });
  /** Dispatches an event and waits for what it asked to wait for. */
  const dispatch = async (type: string, fields: Record<string, unknown> = {}) => {
    let waited: Promise<unknown> | undefined;
    let answer: Promise<Response> | undefined;
    listeners.get(type)?.({
      ...fields,
      waitUntil: (p: Promise<unknown>) => {
        waited = p;
      },
      respondWith: (p: Promise<Response>) => {
        answer = p;
      },
    });
    await waited;
    return answer === undefined ? undefined : await answer;
  };
  return {
    cache,
    fetched,
    dispatch,
    skipped: () => skipped,
    claimed: () => claimed,
    get: (url: string, mode = 'cors', method = 'GET') =>
      dispatch('fetch', { request: { url, mode, method } }),
  };
}

const SITE = { 'index.html': '<html>', 'assets/app.js': 'code', 'packs/p/data.json': '{}' };
const ENTRIES = precacheList(
  Object.entries(SITE).map(([path, text]) => ({ path, bytes: bytes(text) })),
);

describe('precacheList', () => {
  it('lists every file but the service worker, sorted, with the SHA-256 of its bytes', () => {
    const list = precacheList([
      { path: 'sw.js', bytes: bytes('x') },
      { path: 'index.html', bytes: bytes('<html>') },
      { path: 'assets/app.js', bytes: bytes('code') },
    ]);
    expect(list).toEqual([
      { url: 'assets/app.js', revision: sha('code') },
      { url: 'index.html', revision: sha('<html>') },
    ]);
  });
});

describe('the service worker', () => {
  it('keeps every file on install, keyed by its revision, and fetches only what changed', async () => {
    const sw = worker(ENTRIES, SITE);
    await sw.dispatch('install');
    expect([...sw.cache.entries.keys()].sort()).toEqual(
      ENTRIES.map((e) => `${SCOPE}${e.url}?__rev=${e.revision}`).sort(),
    );
    expect(sw.fetched).toHaveLength(3);

    // The next build changes one file: only that one is fetched.
    const next = { ...SITE, 'assets/app.js': 'new code' };
    const nextEntries = precacheList(
      Object.entries(next).map(([path, text]) => ({ path, bytes: bytes(text) })),
    );
    const updated = worker(nextEntries, next, sw.cache);
    await updated.dispatch('install');
    expect(updated.fetched).toEqual([`${SCOPE}assets/app.js`]);
    // Until it takes over, the old files stay for the page that is open.
    expect(sw.cache.entries.size).toBe(4);
    await updated.dispatch('activate');
    expect(sw.cache.entries.size).toBe(3);
    expect(updated.claimed()).toBe(1);
  });

  it('fails the install when a file is missing or is not the built one', async () => {
    const missing = worker(ENTRIES, {
      ...SITE,
      'packs/p/data.json': undefined as unknown as string,
    });
    await expect(missing.dispatch('install')).rejects.toThrow(/answered 404/);
    const stale = worker(ENTRIES, { ...SITE, 'assets/app.js': 'old code' });
    await expect(stale.dispatch('install')).rejects.toThrow(/not the built file/);
  });

  it('answers from the cache, sends navigations in the scope to index.html, and leaves the rest', async () => {
    const sw = worker(ENTRIES, SITE);
    await sw.dispatch('install');
    sw.fetched.length = 0;
    expect(await (await sw.get(`${SCOPE}assets/app.js?v=1`))?.text()).toBe('code');
    expect(await (await sw.get(SCOPE, 'navigate'))?.text()).toBe('<html>');
    expect(await (await sw.get(`${SCOPE}other/`, 'navigate'))?.text()).toBe('<html>');
    expect(sw.fetched).toEqual([]);
    // Outside the scope, not kept, or not a GET: the browser goes to the network itself.
    expect(await sw.get('https://example.test/', 'navigate')).toBeUndefined();
    expect(await sw.get(`${SCOPE}unknown.json`)).toBeUndefined();
    expect(await sw.get(`${SCOPE}assets/app.js`, 'cors', 'POST')).toBeUndefined();
  });

  it('takes over only when the page asks', async () => {
    const sw = worker(ENTRIES, SITE);
    await sw.dispatch('message', { data: { type: 'other' } });
    await sw.dispatch('message', { data: null });
    expect(sw.skipped()).toBe(0);
    await sw.dispatch('message', { data: { type: 'SKIP_WAITING' } });
    expect(sw.skipped()).toBe(1);
  });
});

const APP = {
  name: 'Test Game',
  shortName: 'Test',
  themeColor: '#102030',
  backgroundColor: '#000000',
  icons: { '192': 'icons/a.png', '512': 'icons/b.png', apple: 'icons/c.png' },
};

describe('webManifest and appHeadTags', () => {
  it('writes the manifest with the pack icons, standalone, in the scope', () => {
    const manifest = JSON.parse(
      webManifest(APP, { packPath: 'packs/p/', orientation: 'landscape' }),
    );
    expect(manifest).toEqual({
      name: 'Test Game',
      short_name: 'Test',
      start_url: './',
      scope: './',
      display: 'standalone',
      orientation: 'landscape',
      theme_color: '#102030',
      background_color: '#000000',
      icons: [
        { src: 'packs/p/icons/a.png', sizes: '192x192', type: 'image/png' },
        { src: 'packs/p/icons/b.png', sizes: '512x512', type: 'image/png' },
      ],
    });
    expect(
      JSON.parse(webManifest(APP, { packPath: 'packs/p/', orientation: 'any' })).orientation,
    ).toBeUndefined();
  });

  it('links the manifest and the iOS icon under the base', () => {
    expect(appHeadTags(APP, '/pr-3/play/game/', 'packs/p/')).toEqual([
      { tag: 'link', attrs: { rel: 'manifest', href: '/pr-3/play/game/manifest.json' } },
      { tag: 'meta', attrs: { name: 'theme-color', content: '#102030' } },
      {
        tag: 'link',
        attrs: { rel: 'apple-touch-icon', href: '/pr-3/play/game/packs/p/icons/c.png' },
      },
      { tag: 'meta', attrs: { name: 'apple-mobile-web-app-title', content: 'Test' } },
    ]);
  });
});

describe('pngSize', () => {
  it('reads the size from the header, and nothing from other files', () => {
    const header = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0,
      192, 0, 0, 0, 180,
    ]);
    expect(pngSize(header)).toEqual({ width: 192, height: 180 });
    expect(pngSize(bytes('not a png at all, long enough'))).toBeUndefined();
  });
});
