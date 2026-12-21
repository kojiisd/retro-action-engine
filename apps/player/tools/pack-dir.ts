// The pack a build or the dev server uses (M4-2, ADR-0032). Node only: vite.config.ts reads it.
// `PACK_DIR` names a pack directory, absolute or relative to the repository root; without it the
// sample pack. The pack is served and copied at `packs/<id>/`, its id from `pack.json`.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { FetchLike, loadPack as LoadPack } from '@retro-action-engine/pack';

/** The repository root (this file is `apps/player/tools/pack-dir.ts`). */
export const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
/** The pack when `PACK_DIR` is not given. */
export const DEFAULT_PACK = 'packs/sample';

/** Pack files are data. Anything else in the directory is not served or copied. */
export const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.json': 'application/json',
  '.tmj': 'application/json',
  '.png': 'image/png',
  // Sounds (ADR-0033): WAV for now; the formats are settled in M4-5.
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
};

export const typeOf = (file: string): string | undefined =>
  CONTENT_TYPES[file.slice(file.lastIndexOf('.'))];

export interface PackDir {
  /** Absolute, ending with the path separator. */
  readonly dir: string;
  readonly id: string;
  /** Where the app finds it, under the base URL: `packs/<id>/`. */
  readonly path: string;
  /** Pack-relative paths (`/` separated) that the game does not read and the build leaves out. */
  readonly skip: ReadonlySet<string>;
}

/** Same rule as `pack.json`'s `id` in the pack schema. */
const PACK_ID = /^[a-z0-9-]+$/;

/**
 * The pack directory from `PACK_DIR` (`value`). Throws with a message that names `PACK_DIR`
 * when the directory or its `pack.json` cannot be used; the full check is `checkPack`.
 */
export function resolvePackDir(value: string | undefined, root: string = REPO_ROOT): PackDir {
  const given = value === undefined || value.trim() === '' ? DEFAULT_PACK : value;
  const abs = isAbsolute(given) ? resolve(given) : resolve(root, given);
  let isDir = false;
  try {
    isDir = statSync(abs).isDirectory();
  } catch {
    // reported below
  }
  if (!isDir) throw new Error(`PACK_DIR: "${given}" is not a directory (${abs})`);
  let manifest: { id?: unknown; files?: { analysis?: unknown } };
  try {
    manifest = JSON.parse(readFileSync(join(abs, 'pack.json'), 'utf8'));
  } catch (error) {
    throw new Error(`PACK_DIR: no readable pack.json in ${abs} (${(error as Error).message})`);
  }
  const id = manifest.id;
  if (typeof id !== 'string' || !PACK_ID.test(id)) {
    throw new Error(
      `PACK_DIR: pack.json in ${abs} has no valid "id" (lowercase letters, digits, -)`,
    );
  }
  const skip = new Set<string>();
  const analysis = manifest.files?.analysis;
  if (typeof analysis === 'string') skip.add(analysis.replace(/^\.\//, ''));
  return { dir: abs.endsWith(sep) ? abs : abs + sep, id, path: `packs/${id}/`, skip };
}

/** The pack's data files, pack-relative and `/` separated, in a stable order. */
export function packFiles(pack: PackDir): string[] {
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      .flatMap((entry) => {
        const path = join(dir, entry.name);
        return entry.isDirectory() ? walk(path) : [path];
      });
  return walk(pack.dir)
    .filter((file) => typeOf(file) !== undefined)
    .map((file) => relative(pack.dir, file).split(sep).join('/'))
    .filter((path) => !pack.skip.has(path));
}

/**
 * The file a request for `rest` (the URL path after `packs/<id>/`) serves, or undefined when it
 * is not a data file of the pack (outside the directory, another type, or left out).
 */
export function servedFile(pack: PackDir, rest: string): string | undefined {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rest);
  } catch {
    return undefined;
  }
  const file = resolve(pack.dir, decoded);
  if (!file.startsWith(pack.dir) || typeOf(file) === undefined) return undefined;
  if (pack.skip.has(relative(pack.dir, file).split(sep).join('/'))) return undefined;
  return file;
}

/** The pack read the way the browser reads it, through `loadPack`'s `FetchLike`. */
function fileSource(dir: string): { baseUrl: string; fetchLike: FetchLike } {
  const baseUrl = pathToFileURL(dir).href;
  const fetchLike: FetchLike = async (url) => {
    if (!url.startsWith(baseUrl)) return { ok: false, status: 403, text: async () => '' };
    try {
      const text = await readFile(fileURLToPath(url), 'utf8');
      return { ok: true, status: 200, text: async () => text };
    } catch {
      return { ok: false, status: 404, text: async () => '' };
    }
  };
  return { baseUrl, fetchLike };
}

/**
 * The problems `loadPack` finds in the pack (`file#/pointer: message`), as the game would see
 * them; empty when it loads. `loadPack` is passed in: the Vite config cannot import the
 * workspace's TypeScript directly, it loads it through Vite.
 */
export async function checkPack(
  pack: PackDir,
  loadPack: typeof LoadPack,
): Promise<{ errors: readonly string[]; warnings: readonly string[] }> {
  const { baseUrl, fetchLike } = fileSource(pack.dir);
  try {
    const loaded = await loadPack(fetchLike, baseUrl);
    return { errors: [], warnings: loaded.warnings };
  } catch (error) {
    const issues = (error as { issues?: unknown }).issues;
    if (Array.isArray(issues)) return { errors: issues as string[], warnings: [] };
    throw error;
  }
}
