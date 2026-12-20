// Writes the pack of other-pack.e2e.ts (ADR-0032): the sample pack under another id and name,
// in apps/player/e2e-pack/ (gitignored). Run by Node before the second e2e build.
import { cp, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export const OTHER_PACK_ID = 'e2e-other';
export const OTHER_PACK_NAME = 'E2E Other Pack';

const sample = fileURLToPath(new URL('../../../packs/sample/', import.meta.url));
const out = fileURLToPath(new URL('../e2e-pack/', import.meta.url));

async function edit(file: string, change: (json: Record<string, unknown>) => void) {
  const path = `${out}${file}`;
  const json = JSON.parse(await readFile(path, 'utf8'));
  change(json);
  await writeFile(path, JSON.stringify(json, null, 2));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await rm(out, { recursive: true, force: true });
  await cp(sample, out, { recursive: true });
  await edit('pack.json', (m) => {
    m.id = OTHER_PACK_ID;
    m.name = OTHER_PACK_NAME;
  });
  for (const lang of ['ja', 'en']) {
    await edit(`data/strings.${lang}.json`, (s) => {
      s.title = OTHER_PACK_NAME;
    });
  }
}
