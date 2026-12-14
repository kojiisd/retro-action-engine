import { describe, expect, it } from 'vitest';
import { packJsonSchemas } from './json-schema';

describe('packJsonSchemas', () => {
  const schemas = packJsonSchemas();

  it('writes one draft 2020-12 schema per kind of file, without $id', () => {
    for (const schema of Object.values(schemas)) {
      expect(schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
      expect(schema).not.toHaveProperty('$id');
      expect(schema.type).toBe('object');
    }
    expect(Object.keys(schemas)).toContain('pack');
    expect(Object.keys(schemas)).toContain('credits');
  });

  it('keeps fields that have a default optional (input side)', () => {
    const events = schemas.events as {
      properties: { events: { additionalProperties: { required: string[] } } };
    };
    expect(events.properties.events.additionalProperties.required).toEqual(['actions']);
    const credits = schemas.credits as {
      properties: { assets: { items: { required: string[] } } };
    };
    expect(credits.properties.assets.items.required).toEqual([
      'path',
      'author',
      'license',
      'source',
    ]);
  });

  it('keeps the patterns of gamepad input names', () => {
    expect(JSON.stringify(schemas.input)).toContain('^button\\\\d+$');
  });
});
