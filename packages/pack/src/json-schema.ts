import { z } from 'zod';
import {
  analysisSchema,
  atlasSchema,
  audioSchema,
  cameraSchema,
  charactersSchema,
  creditsSchema,
  enemiesSchema,
  eventsSchema,
  feelSchema,
  gimmicksSchema,
  inputSchema,
  itemsSchema,
  rulesSchema,
  stringsSchema,
  uiSchema,
} from './schema/data';
import { manifestSchema } from './schema/manifest';
import { mapSchema, tilesetSchema } from './schema/tiled';

/**
 * The schema of each kind of pack file, by the name its JSON Schema is written under
 * (`schemas/<name>.schema.json`, ADR-0006). The order is the order of docs/pack-spec.md.
 */
const FILE_SCHEMAS = {
  pack: manifestSchema,
  characters: charactersSchema,
  rules: rulesSchema,
  feel: feelSchema,
  input: inputSchema,
  camera: cameraSchema,
  items: itemsSchema,
  gimmicks: gimmicksSchema,
  enemies: enemiesSchema,
  events: eventsSchema,
  audio: audioSchema,
  strings: stringsSchema,
  ui: uiSchema,
  atlas: atlasSchema,
  tileset: tilesetSchema,
  map: mapSchema,
  credits: creditsSchema,
  analysis: analysisSchema,
} as const;

export type PackFileKind = keyof typeof FILE_SCHEMAS;

/**
 * JSON Schema (draft 2020-12) for each kind of pack file, generated from the zod schemas the
 * loader uses, for editor completion. They describe the shape of one file only: references
 * between files, value checks that need code and the ranges of numbers converted to Fx are left to
 * `loadPack` (`pack-cli validate`). The input side is used, so fields with a default stay optional.
 * No `$id`: the schemas are not published at a URL (ADR-0006).
 */
export function packJsonSchemas(): Record<PackFileKind, Record<string, unknown>> {
  const out = {} as Record<PackFileKind, Record<string, unknown>>;
  for (const kind of Object.keys(FILE_SCHEMAS) as PackFileKind[]) {
    out[kind] = z.toJSONSchema(FILE_SCHEMAS[kind], { io: 'input' }) as Record<string, unknown>;
  }
  return out;
}
