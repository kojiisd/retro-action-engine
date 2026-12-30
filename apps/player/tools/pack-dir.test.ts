import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { loadPack } from '@retro-action-engine/pack';
import { afterEach, describe, expect, it } from 'vitest';
import { checkPack, packFiles, REPO_ROOT, resolvePackDir, servedFile } from './pack-dir';

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

/** A copy of the sample pack in a temporary directory, with `pack.json` changed. */
async function samplePack(change: (manifest: Record<string, unknown>) => void = () => {}) {
  const dir = await mkdtemp(join(tmpdir(), 'player-pack-'));
  dirs.push(dir);
  await cp(join(REPO_ROOT, 'packs/sample'), dir, { recursive: true });
  const path = join(dir, 'pack.json');
  const manifest = JSON.parse(await readFile(path, 'utf8'));
  change(manifest);
  await writeFile(path, JSON.stringify(manifest));
  return dir;
}

describe('resolvePackDir (ADR-0032)', () => {
  it('uses the sample pack without PACK_DIR, at packs/<id>/', () => {
    for (const value of [undefined, '', '  ']) {
      const pack = resolvePackDir(value);
      expect(pack.dir).toBe(join(REPO_ROOT, 'packs', 'sample') + sep);
      expect(pack.id).toBe('sample');
      expect(pack.path).toBe('packs/sample/');
      expect([...pack.skip]).toEqual(['data/analysis.json']);
    }
  });

  it('reads a relative path from the repository root and an absolute path as it is', async () => {
    expect(resolvePackDir('packs/sample').id).toBe('sample');
    const dir = await samplePack((m) => {
      m.id = 'my-game';
      delete (m.files as Record<string, unknown>).analysis;
    });
    const pack = resolvePackDir(dir);
    expect(pack.path).toBe('packs/my-game/');
    expect(pack.skip.size).toBe(0);
  });

  it('names PACK_DIR when the directory, its pack.json or its id cannot be used', async () => {
    expect(() => resolvePackDir('no/such/pack')).toThrow(
      /^PACK_DIR: "no\/such\/pack" is not a directory/,
    );
    expect(() => resolvePackDir(join(REPO_ROOT, 'packs/sample/pack.json'))).toThrow(
      /is not a directory/,
    );
    const empty = await mkdtemp(join(tmpdir(), 'player-pack-'));
    dirs.push(empty);
    expect(() => resolvePackDir(empty)).toThrow(/^PACK_DIR: no readable pack.json/);
    const bad = await samplePack((m) => {
      m.id = '../Other';
    });
    expect(() => resolvePackDir(bad)).toThrow(/has no valid "id"/);
  });
});

describe('packFiles and servedFile', () => {
  it('lists the data files only, leaving out what the game does not read', async () => {
    const dir = await samplePack();
    await writeFile(join(dir, 'notes.txt'), 'not data');
    await mkdir(join(dir, 'scripts'));
    await writeFile(join(dir, 'scripts', 'run.js'), 'alert(1)');
    const files = packFiles(resolvePackDir(dir));
    expect(files).toContain('pack.json');
    expect(files).toContain('rooms/hub.tmj');
    expect(files).toContain('atlases/characters.png');
    expect(files).not.toContain('data/analysis.json');
    expect(files.some((f) => f.endsWith('.txt') || f.endsWith('.js'))).toBe(false);
    expect(files).toEqual([...files].sort());
  });

  it('serves pack data files and nothing outside the pack', () => {
    const pack = resolvePackDir(undefined);
    expect(servedFile(pack, 'data/rules.json')).toBe(join(pack.dir, 'data', 'rules.json'));
    expect(servedFile(pack, 'rooms%2Fhub.tmj')).toBe(join(pack.dir, 'rooms', 'hub.tmj'));
    expect(servedFile(pack, '../../package.json')).toBeUndefined();
    expect(servedFile(pack, '%2e%2e/%2e%2e/package.json')).toBeUndefined();
    expect(servedFile(pack, 'data/analysis.json')).toBeUndefined();
    expect(servedFile(pack, 'LICENSE')).toBeUndefined();
    expect(servedFile(pack, '%E0%A4%A')).toBeUndefined();
  });
});

describe('checkPack', () => {
  it('passes the sample pack and reports problems the way the game would', async () => {
    expect((await checkPack(resolvePackDir(undefined), loadPack)).errors).toEqual([]);
    const dir = await samplePack();
    const rules = join(dir, 'data/rules.json');
    const json = JSON.parse(await readFile(rules, 'utf8'));
    json.hp.down.blinkTicks = 'lots';
    await writeFile(rules, JSON.stringify(json));
    const { errors } = await checkPack(resolvePackDir(dir), loadPack);
    expect(errors).toEqual([
      'data/rules.json#/hp/down/blinkTicks: Invalid input: expected number, received string',
    ]);
  });
});
