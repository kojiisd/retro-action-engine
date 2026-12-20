import { access } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type FetchLike,
  type LoadedPack,
  loadPack,
  PackLoadError,
  PathError,
  packUrl,
  resolvePackPath,
} from '@retro-action-engine/pack';
import { dirSource } from './dir-fetch';

/** What `validate` found in one pack directory. */
export interface ValidateResult {
  /** `file#/pointer: message`, sorted as the loader reports them. Empty when the pack is valid. */
  readonly errors: readonly string[];
  /** Problems that do not stop the game from loading. */
  readonly warnings: readonly string[];
  /** Pack id and the number of rooms, when it loaded. */
  readonly summary?: { readonly id: string; readonly rooms: number };
  /** The pack as loaded, with its `analysis.json` (ADR-0031), when it loaded. */
  readonly pack?: LoadedPack;
}

/**
 * Checks a pack directory: everything `loadPack` checks (the shape of each file, references
 * between files, the credits of every image, `analysis.json` when the pack has one), then that
 * every file `credits.json` lists exists.
 * The second part needs the file system, so the loader in the browser does not do it.
 */
export async function validatePack(dir: string): Promise<ValidateResult> {
  const { baseUrl, fetchLike } = dirSource(dir);
  let loaded: Awaited<ReturnType<typeof loadPack>>;
  try {
    loaded = await loadPack(fetchLike, baseUrl, { analysis: true });
  } catch (error) {
    if (error instanceof PackLoadError) return { errors: error.issues, warnings: [] };
    throw error;
  }
  const errors = await missingCredited(dir, fetchLike, baseUrl);
  return {
    errors,
    warnings: loaded.warnings,
    summary: { id: loaded.runtime.id, rooms: Object.keys(loaded.runtime.rooms).length },
    pack: loaded,
  };
}

/** Credited files that are not in the pack. Runs after a successful load (the files parsed). */
async function missingCredited(
  dir: string,
  fetchLike: FetchLike,
  baseUrl: string,
): Promise<string[]> {
  const read = async (path: string): Promise<unknown> =>
    JSON.parse(await (await fetchLike(packUrl(baseUrl, path))).text());
  const manifest = (await read('pack.json')) as { credits?: string };
  if (manifest.credits === undefined) return [];
  const creditsFile = resolvePackPath('pack.json', manifest.credits);
  const credits = (await read(creditsFile)) as { assets: { path: string }[] };
  const errors: string[] = [];
  for (const [i, entry] of credits.assets.entries()) {
    let path: string;
    try {
      path = resolvePackPath(creditsFile, entry.path);
    } catch (error) {
      if (error instanceof PathError) continue; // the loader has reported it
      throw error;
    }
    try {
      await access(join(dir, ...path.split('/')));
    } catch {
      errors.push(`${creditsFile}#/assets/${i}/path: "${path}" is not in the pack`);
    }
  }
  return errors;
}
