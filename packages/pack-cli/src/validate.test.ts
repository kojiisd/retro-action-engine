import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { dirSource } from './dir-fetch';
import { validatePack } from './validate';

const SAMPLE = fileURLToPath(new URL('../../../packs/sample/', import.meta.url));

// biome-ignore lint/suspicious/noExplicitAny: pack JSON edited by path in tests
type Json = Record<string, any>;

const copies: string[] = [];
afterEach(async () => {
  for (const dir of copies.splice(0)) await rm(dir, { recursive: true, force: true });
});

/** A copy of the sample pack in a temporary directory, to break. */
async function sampleCopy(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'pack-cli-'));
  copies.push(dir);
  await cp(SAMPLE, dir, { recursive: true });
  return dir;
}

async function edit(dir: string, path: string, change: (json: Json) => void): Promise<void> {
  const json = JSON.parse(await readFile(join(dir, path), 'utf8')) as Json;
  change(json);
  await writeFile(join(dir, path), JSON.stringify(json));
}

describe('validatePack', () => {
  it('passes the sample pack', async () => {
    const result = await validatePack(SAMPLE);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.summary?.id).toBe('sample');
  });

  it('reports the shape of a file at the path of the bad value', async () => {
    const dir = await sampleCopy();
    await edit(dir, 'data/characters.json', (c) => {
      delete c.characters[0].collider;
    });
    await edit(dir, 'data/rules.json', (r) => {
      r.hp.down.blinkTicks = 'lots';
    });
    const { errors } = await validatePack(dir);
    expect(errors.some((e) => e.startsWith('data/characters.json#/characters/0/collider:'))).toBe(
      true,
    );
    expect(errors.some((e) => e.startsWith('data/rules.json#/hp/down/blinkTicks:'))).toBe(true);
  });

  it('reports a missing file', async () => {
    const dir = await sampleCopy();
    await rm(join(dir, 'data/camera.json'));
    const { errors } = await validatePack(dir);
    expect(errors).toContain('data/camera.json#: could not be read (HTTP 404)');
  });

  it('reports references between files', async () => {
    const dir = await sampleCopy();
    await edit(dir, 'pack.json', (p) => {
      p.entry.spawnId = 'nowhere';
    });
    const { errors } = await validatePack(dir);
    expect(errors.some((e) => e.startsWith('pack.json#/entry/spawnId:'))).toBe(true);
  });

  it('reports an image without credits and a credited file that is not in the pack', async () => {
    const dir = await sampleCopy();
    await edit(dir, 'credits.json', (c) => {
      c.assets = c.assets.filter((a: Json) => a.path !== 'tilesets/main.png');
    });
    expect((await validatePack(dir)).errors).toEqual([
      'credits.json#/assets: no entry for "tilesets/main.png", which the pack uses',
    ]);
    await edit(dir, 'credits.json', (c) => {
      c.assets.push({ ...c.assets[0], path: 'tilesets/main.png' });
      c.assets.push({ ...c.assets[0], path: 'atlases/missing.png' });
    });
    const { errors } = await validatePack(dir);
    expect(errors).toEqual([
      expect.stringMatching(
        /^credits\.json#\/assets\/\d+\/path: "atlases\/missing\.png" is not in the pack$/,
      ),
    ]);
  });
});

describe('dirSource', () => {
  it('serves files under the directory and refuses others', async () => {
    const { baseUrl, fetchLike } = dirSource(SAMPLE);
    expect(baseUrl.endsWith('/packs/sample/')).toBe(true);
    const pack = await fetchLike(`${baseUrl}pack.json`);
    expect(pack.ok).toBe(true);
    expect(JSON.parse(await pack.text()).id).toBe('sample');
    expect((await fetchLike(`${baseUrl}nothing.json`)).status).toBe(404);
    expect((await fetchLike(new URL('../../package.json', baseUrl).href)).status).toBe(403);
  });
});
