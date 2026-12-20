import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { reachPack } from './reach';
import { schemaFiles } from './schemas';
import { validatePack } from './validate';

const USAGE = `usage:
  pack-cli validate <pack-dir>     check a pack directory (exit 1 when it has problems)
  pack-cli reach <pack-dir>        validate, then check where the party can go (exit 1 on findings)
  pack-cli schema [--out <dir>]    write the JSON Schema of each pack file (default: schemas)`;

const parse = (argv: readonly string[]) =>
  parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: { out: { type: 'string' }, help: { type: 'boolean', short: 'h' } },
  });

/** Exit codes: 0 done, 1 the pack has problems, 2 bad arguments. */
async function main(argv: readonly string[]): Promise<number> {
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse(argv);
  } catch (error) {
    console.error(`${error instanceof Error ? error.message : String(error)}\n${USAGE}`);
    return 2;
  }
  const { values, positionals } = parsed;
  const [command, ...rest] = positionals;
  if (values.help === true) {
    console.log(USAGE);
    return 0;
  }
  if (command === 'validate' && rest.length === 1 && values.out === undefined) {
    const dir = rest[0] as string;
    const result = await validatePack(dir);
    for (const warning of result.warnings) console.warn(`warning: ${warning}`);
    for (const error of result.errors) console.error(error);
    if (result.errors.length > 0) {
      console.error(`${dir}: ${result.errors.length} problem(s)`);
      return 1;
    }
    console.log(`${dir}: ok (pack "${result.summary?.id}", ${result.summary?.rooms} room(s))`);
    return 0;
  }
  if (command === 'reach' && rest.length === 1 && values.out === undefined) {
    const dir = rest[0] as string;
    const result = await reachPack(dir, { now: () => performance.now() });
    for (const warning of result.warnings) console.warn(`warning: ${warning}`);
    for (const error of result.errors) console.error(error);
    if (result.summary !== undefined) console.log(`${dir}: ${result.summary}`);
    if (result.errors.length > 0) {
      console.error(`${dir}: ${result.errors.length} problem(s)`);
      return 1;
    }
    console.log(`${dir}: ok`);
    return 0;
  }
  if (command === 'schema' && rest.length === 0) {
    const out = values.out ?? 'schemas';
    const files = schemaFiles();
    await mkdir(out, { recursive: true });
    for (const [name, text] of files) await writeFile(join(out, name), text);
    console.log(`wrote ${files.size} schema(s) to ${out}`);
    return 0;
  }
  console.error(USAGE);
  return 2;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  },
);
