import { packJsonSchemas } from '@retro-action-engine/pack';

/**
 * The JSON Schema files `schema` writes: `<kind>.schema.json` → its text (two-space indent, a
 * newline at the end). Generated from the loader's zod schemas, so they never drift from it.
 */
export function schemaFiles(): Map<string, string> {
  const files = new Map<string, string>();
  for (const [kind, schema] of Object.entries(packJsonSchemas())) {
    files.set(`${kind}.schema.json`, `${JSON.stringify(schema, null, 2)}\n`);
  }
  return files;
}
