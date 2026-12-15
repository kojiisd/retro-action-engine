import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { FetchLike } from '@retro-action-engine/pack';

/** A pack directory read through `loadPack`'s `FetchLike`, the way a browser reads it over HTTP. */
export interface DirSource {
  /** `file:` URL of the directory, ending with `/`. */
  readonly baseUrl: string;
  readonly fetchLike: FetchLike;
}

/**
 * Serves the files under `dir`. A missing file is a 404, like on the site. URLs outside the
 * directory are refused as well (`loadPack` already rejects pack paths that leave the pack).
 */
export function dirSource(dir: string): DirSource {
  const baseUrl = pathToFileURL(`${resolve(dir)}/`).href;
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
