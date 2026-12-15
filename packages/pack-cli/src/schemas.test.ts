import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { schemaFiles } from './schemas';

const COMMITTED = fileURLToPath(new URL('../../../schemas/', import.meta.url));

describe('schemaFiles', () => {
  it('matches the committed schemas/ (run `pnpm schema:emit` after changing a pack schema)', async () => {
    const files = schemaFiles();
    const committed = (await readdir(COMMITTED)).filter((f) => f.endsWith('.schema.json')).sort();
    expect(committed).toEqual([...files.keys()].sort());
    for (const [name, text] of files) {
      expect(await readFile(`${COMMITTED}${name}`, 'utf8'), name).toBe(text);
    }
  });
});
