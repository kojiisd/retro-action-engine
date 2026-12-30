import { z } from 'zod';

const id = z.string().regex(/^[a-z0-9-]+$/, 'use lowercase letters, digits and "-"');
const path = z.string().min(1);
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'use a color like "#000000"');

/** `pack.json` (docs/pack-spec.md 3). */
export const manifestSchema = z.object({
  formatVersion: z.literal('1.0'),
  id,
  name: z.string().min(1),
  version: z.string().regex(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/, 'not a semver version'),
  engine: z.object({ formatVersion: z.string().min(1) }),
  display: z.object({
    width: z.int().positive(),
    height: z.int().positive(),
    hudReserve: z.object({ top: z.int().nonnegative(), bottom: z.int().nonnegative() }),
    orientation: z.enum(['landscape', 'portrait', 'any']),
  }),
  tileSize: z.int().positive(),
  entry: z.object({ roomId: z.string().min(1), spawnId: z.string().min(1) }),
  files: z.object({
    rooms: z.array(path).min(1),
    tilesets: z.array(path).min(1),
    atlases: z.record(z.string().min(1), path),
    characters: path,
    rules: path,
    feel: path,
    input: path,
    camera: path.optional(),
    enemies: path.optional(),
    items: path.optional(),
    gimmicks: path.optional(),
    events: path.optional(),
    audio: path.optional(),
    strings: z.record(z.string().min(1), path).optional(),
    ui: path.optional(),
    /** Settings of the reachability check (ADR-0031). Read by `pack-cli`, not by the game. */
    analysis: path.optional(),
  }),
  saveCompat: z.string().min(1),
  licenses: z.object({ code: z.string().min(1), assets: z.string().min(1) }),
  credits: path,
  /**
   * The installed game (ADR-0010, revision M4-4): its name and icons on a home screen, and the
   * colors of the window around it. Without it the build has no web app manifest.
   */
  app: z
    .object({
      name: z.string().min(1),
      /** Under the icon on a home screen, where the name may not fit. */
      shortName: z.string().min(1).max(12),
      themeColor: color,
      backgroundColor: color,
      /** PNG images of these sizes: 192 and 512 px square, and 180 px for iOS. */
      icons: z.object({ '192': path, '512': path, apple: path }),
    })
    .optional(),
});
export type Manifest = z.infer<typeof manifestSchema>;
