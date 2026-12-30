import { ACTIONS, type ActionId, SOUND_EVENTS, UI_SOUND_EVENTS } from '@retro-action-engine/core';
import { z } from 'zod';

const px = z.number().finite();
const ticks = z.int().nonnegative();
const name = z.string().min(1);

/** Animation (docs/pack-spec.md 4.1). */
export const animationSchema = z.object({
  frames: z
    .array(
      z.object({
        frame: name,
        ticks: z.int().positive(),
        // Attack hitbox (ADR-0017), px from the feet center, facing right.
        hitbox: z.object({ x: px, y: px, w: px.positive(), h: px.positive() }).optional(),
      }),
    )
    .min(1),
  loop: z.boolean(),
});

/** The motion values of a feel profile, in px (docs/input-and-feel.md 8.2). */
export const feelMotionShape = {
  runSpeed: px,
  groundAccel: px,
  groundDecel: px,
  turnDecel: px,
  airAccel: px,
  airDecel: px,
  airControl: px,
  jumpVelocity: px,
  gravity: px,
  fallGravityScale: px,
  maxFallSpeed: px,
  jumpCutScale: px,
  minJumpTicks: ticks,
  apexGravityScale: px,
  apexThreshold: px,
  coyoteTicks: ticks,
  jumpBufferTicks: ticks,
  dropThroughTicks: ticks,
  landingLagTicks: ticks,
};

/** `characters.json`. Enemies-only fields (hitboxes) come with M3. */
export const charactersSchema = z.object({
  characters: z
    .array(
      z.object({
        id: z.string().regex(/^[a-z0-9-]+$/, 'use lowercase letters, digits and "-"'),
        name,
        abilityTags: z.array(name),
        hp: z.object({ max: z.int().positive() }).optional(),
        collider: z.object({ w: px.positive(), h: px.positive(), ox: px, oy: px }),
        sprite: z.object({ atlas: name, animations: z.record(name, animationSchema) }),
        feelOverrides: z.object(feelMotionShape).partial().optional(),
      }),
    )
    .min(1),
});

/** One kind of HP-draining tile (ADR-0016). */
const hazardSchema = z.object({
  damage: z.int().positive(),
  intervalTicks: z.int().positive(),
  byTag: z
    .array(
      z.object({
        anyTag: z.array(name).min(1),
        damage: z.int().positive().optional(),
        intervalTicks: z.int().positive().optional(),
      }),
    )
    .optional(),
});

/**
 * `rules.json`. `party`, and `hp` and `hazards` in the part ADR-0016 brings forward, are used;
 * the rest is kept for later milestones.
 */
export const rulesSchema = z.looseObject({
  party: z.object({
    members: z.array(name).min(1),
    switch: z.object({
      mode: z.enum(['anywhere', 'atPoints', 'never']),
      cooldownTicks: ticks,
      requireGrounded: z.boolean(),
      placement: z.enum(['same', 'spawn']),
    }),
  }),
  hp: z
    .object({
      // HP is kept per character: a shared HP is not made (ADR-0028).
      scope: z.literal('perCharacter'),
      onDeath: z.enum(['switchToAlive', 'respawnAtSavePoint', 'gameOver']),
      onAllDown: z.enum(['respawnAtSavePoint', 'gameOver']),
      // The going-down effect (ADR-0025).
      down: z
        .object({
          blinkTicks: ticks,
          fallTicks: ticks,
          soul: z
            .object({
              atlas: name,
              frames: z.array(z.object({ frame: name, ticks: z.int().positive() })).min(1),
              riseSpeed: px.nonnegative(),
            })
            .optional(),
        })
        .optional(),
    })
    .optional(),
  hazards: z.record(name, hazardSchema).optional(),
  // ADR-0021. The party shares its items: `perCharacter` is not made (ADR-0028; the loader
  // says so).
  inventory: z.object({ scope: z.enum(['shared', 'perCharacter']) }).optional(),
  gating: z.object({ subject: z.enum(['active', 'anyInParty']) }).optional(),
  combat: z.lazy(() => combatSchema).optional(),
  drops: z.lazy(() => dropRulesSchema).optional(),
  // Saves (ADR-0007, ADR-0027): read by the app.
  save: z
    .object({
      slots: z.int().min(1).max(3),
      autosave: z.object({ onRoomTransition: z.boolean() }),
    })
    .optional(),
});

const spriteRef = z.object({ atlas: name, frame: name });

const hurtSchema = z.object({
  invulnTicks: ticks,
  stunTicks: ticks,
  knockback: z.object({ x: px.nonnegative(), y: px.nonnegative() }),
});

/** `rules.combat` (ADR-0022). */
export const combatSchema = z.object({
  swordDamage: z.int().positive(),
  player: hurtSchema,
  enemy: hurtSchema,
});

/** `rules.drops` (ADR-0024): what beaten enemies drop falls, waits, blinks and goes. */
export const dropRulesSchema = z.object({
  gravity: px.positive(),
  maxFallSpeed: px.positive(),
  box: z.object({ w: px.positive(), h: px.positive() }),
  lifetimeTicks: z.int().positive(),
  blinkTicks: ticks,
});

/**
 * `enemies.json` (docs/pack-spec.md 4.2, ADR-0022). Behavior steps are checked by the loader,
 * which knows which ones work yet.
 */
export const enemiesSchema = z.object({
  enemies: z.array(
    z.object({
      id: z.string().regex(/^[a-z0-9-]+$/, 'use lowercase letters, digits and "-"'),
      hp: z.int().positive(),
      damage: z.int().nonnegative(),
      collider: z.object({ w: px.positive(), h: px.positive(), ox: px, oy: px }),
      sprite: z.object({ atlas: name, animations: z.record(name, animationSchema) }),
      behavior: z.object({
        initial: name,
        states: z.record(
          name,
          z.object({
            actions: z.array(z.looseObject({ type: name })),
            transitions: z.array(z.object({ when: z.looseObject({ type: name }), to: name })),
          }),
        ),
      }),
      fall: z.object({ gravity: px.positive(), maxFallSpeed: px.positive() }).optional(),
      // Shown at its feet when beaten (ADR-0022 revision).
      defeatEffect: z
        .object({
          atlas: name,
          frames: z.array(z.object({ frame: name, ticks: z.int().positive() })).min(1),
        })
        .optional(),
      // Tried in order when beaten (ADR-0024).
      drops: z
        .array(z.object({ itemId: name, chance: z.number().gt(0).lte(1) }))
        .min(1)
        .optional(),
    }),
  ),
  // Projectiles enemies shoot (ADR-0026).
  projectiles: z
    .array(
      z.object({
        id: z.string().regex(/^[a-z0-9-]+$/, 'use lowercase letters, digits and "-"'),
        speed: px.nonnegative(),
        damage: z.int().nonnegative(),
        box: z.object({ w: px.positive(), h: px.positive() }),
        lifetimeTicks: z.int().positive(),
        sprite: z.object({
          atlas: name,
          frames: z.array(z.object({ frame: name, ticks: z.int().positive() })).min(1),
        }),
      }),
    )
    .optional(),
});

/** `items.json` (docs/pack-spec.md 4.3, ADR-0021). `effect` is refused by the loader (later). */
export const itemsSchema = z.object({
  items: z.array(
    z.object({
      id: z.string().regex(/^[a-z0-9-]+$/, 'use lowercase letters, digits and "-"'),
      name,
      kind: z.enum(['key', 'consumable', 'equipment', 'upgrade']),
      grants: z.array(name).optional(),
      effect: z.unknown().optional(),
      stack: z.int().positive(),
      sprite: spriteRef,
      // The map shows every screen while it is held (ADR-0020, M3-6b).
      revealsMap: z.boolean().optional(),
      // HP gained on picking it up; used at once, never held (ADR-0024).
      heal: z.int().positive().optional(),
      // Used from the menu: back to the save point last touched, never used up (ADR-0030).
      returnsToSavePoint: z.boolean().optional(),
    }),
  ),
});

/**
 * `gimmicks.json` (docs/pack-spec.md 4.4, ADR-0021). The parameters depend on the type, and a
 * room's object may override them, so the loader checks them after merging.
 */
export const gimmicksSchema = z.object({
  gimmicks: z.array(
    z.looseObject({
      id: z.string().regex(/^[a-z0-9-]+$/, 'use lowercase letters, digits and "-"'),
      type: name,
      sprite: spriteRef.optional(),
      frameOn: name.optional(),
    }),
  ),
});

/** One condition of an event zone (`zones` layer, ADR-0021). */
export const eventConditionSchema = z.union([
  z.strictObject({ flag: name, is: z.union([z.boolean(), z.int()]) }),
  z.strictObject({ hasItem: name, count: z.int().positive().optional() }),
  z.strictObject({ notItem: name }),
]);

/** One action of an event zone (ADR-0021). */
export const eventActionSchema = z.union([
  z.strictObject({ setFlag: name, value: z.union([z.boolean(), z.int()]).optional() }),
  z.strictObject({ giveItem: name, count: z.int().positive().optional() }),
  z.strictObject({ takeItem: name, count: z.int().positive().optional() }),
]);

/** `events.json` (ADR-0024): named events an enemy's `emit` fires. */
export const eventsSchema = z.object({
  events: z.record(
    name,
    z.object({
      conditions: z.array(eventConditionSchema).default([]),
      actions: z.array(eventActionSchema).min(1),
    }),
  ),
});

/** `feel.json` (docs/pack-spec.md 4.6). */
export const feelSchema = z.object({
  default: name,
  profiles: z.record(
    name,
    z.object({
      name: name.optional(),
      interpolation: z.enum(['linear', 'none']),
      socd: z.enum(['neutral', 'lastWins', 'leftWins']),
      ...feelMotionShape,
      // Motion inside a medium (a tile's `medium`), ADR-0016.
      media: z
        .record(name, z.object({ ...feelMotionShape, swim: z.boolean() }).partial())
        .optional(),
      // While attacking on the ground (ADR-0017). Absent is `stop`.
      attackOnGround: z.enum(['stop', 'move']).optional(),
      // Ladders (ADR-0019). Without `climbSpeed` the profile cannot hold on to a ladder.
      climbSpeed: px.positive().optional(),
      climbJumpVelocity: px.nonnegative().optional(),
      // Attack buffer in ticks (ADR-0017, M3-2c). Absent is 0.
      attackBufferTicks: ticks.optional(),
    }),
  ),
});

const actionId = z.enum(ACTIONS as unknown as [ActionId, ...ActionId[]]);
const gamepadInput = z.union([
  // Plain string checks (not z.custom) so that the JSON Schema keeps the patterns (ADR-0006).
  z
    .string()
    .regex(/^button\d+$/, 'expected "button<number>"')
    .transform((v) => v as `button${number}`),
  z
    .string()
    .regex(/^axis\d+[+-]$/, 'expected "axis<number>+" or "axis<number>-"')
    .transform((v) => v as `axis${number}+` | `axis${number}-`),
  z.enum([
    'dpadUp',
    'dpadDown',
    'dpadLeft',
    'dpadRight',
    'leftStickUp',
    'leftStickDown',
    'leftStickLeft',
    'leftStickRight',
  ]),
]);

const unit = z.number().min(0).max(1);
const touchRadius = z.number().positive().max(0.5);

/** One virtual pad layout (docs/pack-spec.md 4.7, docs/input-and-feel.md 9). */
const touchLayoutSchema = z.object({
  handedness: z.enum(['right', 'left']),
  opacity: unit,
  dpad: z.object({
    cx: unit,
    cy: unit,
    radius: touchRadius,
    deadzoneRatio: z.number().min(0).lt(1),
    floating: z.boolean(),
  }),
  buttons: z.array(z.object({ action: actionId, cx: unit, cy: unit, radius: touchRadius })),
});

/** `input.json` (docs/pack-spec.md 4.7). */
export const inputSchema = z
  .object({
    keyboard: z.partialRecord(actionId, z.array(name)),
    gamepad: z.object({ standard: z.partialRecord(actionId, z.array(gamepadInput)) }),
    analog: z.object({ deadzone: z.number().min(0).max(1), release: z.number().min(0).max(1) }),
    touch: z
      .object({ layout: name, layouts: z.record(name, touchLayoutSchema) })
      .refine((t) => t.layouts[t.layout] !== undefined, {
        message: 'touch.layout must name one of touch.layouts',
        path: ['layout'],
      }),
  })
  .refine((v) => v.analog.release < v.analog.deadzone, {
    message: 'analog.release must be smaller than analog.deadzone (hysteresis)',
    path: ['analog', 'release'],
  });

/** `camera.json` (ADR-0009, ADR-0018). */
export const cameraSchema = z
  .looseObject({
    mode: z.enum(['scroll', 'screenFlip']),
    activationMarginPx: z.int().nonnegative().optional(),
    scroll: z
      .object({
        deadzone: z.object({ w: z.int().nonnegative(), h: z.int().nonnegative() }),
        lookahead: z.object({ x: z.int(), y: z.int() }),
        lerpShift: z.int().min(0).max(8),
        lockY: z.boolean(),
        snapToTileRows: z
          .boolean()
          .refine((v) => !v, 'snapToTileRows is not supported yet (ADR-0009)')
          .optional(),
        followY: z.enum(['always', 'grounded']).optional(),
      })
      .optional(),
    screenFlip: z
      .object({
        transition: z.enum(['cut', 'scroll']),
        transitionTicks: z.int().nonnegative(),
        pauseSimulation: z.boolean(),
        triggerInsetPx: z.int().nonnegative(),
      })
      .optional(),
    roomTransition: z
      .object({ effect: z.enum(['fade', 'cut']), lockTicks: z.int().nonnegative() })
      .optional(),
  })
  .refine((c) => c.mode !== 'scroll' || c.scroll !== undefined, {
    message: 'mode "scroll" needs "scroll"',
    path: ['scroll'],
  })
  .refine((c) => c.mode !== 'screenFlip' || c.screenFlip !== undefined, {
    message: 'mode "screenFlip" needs "screenFlip"',
    path: ['screenFlip'],
  });

/** A JSON Hash atlas (TexturePacker, free-tex-packer, Aseprite). */
export const atlasSchema = z.object({
  frames: z.record(
    name,
    z.looseObject({
      frame: z.object({ x: z.int(), y: z.int(), w: z.int().positive(), h: z.int().positive() }),
    }),
  ),
  meta: z.looseObject({ image: name }),
});

/** `strings.<lang>.json` (docs/pack-spec.md 4.10): flat keys to texts. */
export const stringsSchema = z.record(z.string().min(1), z.string());

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'expected "#rrggbb"');

/** `ui.json` (docs/pack-spec.md 4.11, ADR-0020). */
export const uiSchema = z.object({
  font: z.object({
    image: name,
    cellW: z.int().positive(),
    cellH: z.int().positive(),
    ascent: z.int().nonnegative(),
    glyphs: z.array(z.tuple([z.string().min(1), z.int().positive()])).min(1),
  }),
  colors: z.object({
    border: color,
    fill: color,
    text: color,
    accent: color,
    dim: color,
    cursor: color,
    gauge: color,
    gaugeBack: color,
    // The map's colors (M3-6b); without them the map uses text, dim, accent and cursor.
    map: z.object({ visited: color, revealed: color, here: color, exit: color }).optional(),
  }),
  // The title screen (ADR-0023); without it the game starts right away.
  title: z
    .object({
      name,
      logo: z.object({ atlas: name, frame: name }),
      background: z.object({ roomId: name, spawnId: name }),
    })
    .optional(),
});

/** A sound file, in the formats offered, the first one the browser plays first (ADR-0033). */
const soundSrc = z.array(name).min(1);
/** Loudness against the others, 0 to 1. */
const volume = z.number().min(0).max(1);
const seconds = z.number().finite().nonnegative();

/**
 * The sounds (`audio.json`, docs/pack-spec.md 4.9, ADR-0033): effects, music, and which effect
 * each engine event plays. Times in seconds.
 */
export const audioSchema = z.object({
  sfx: z.record(name, z.object({ src: soundSrc, volume: volume.optional() })),
  bgm: z.record(
    name,
    z.object({
      src: soundSrc,
      volume: volume.optional(),
      // The loop: from loopEnd (default: the end) back to loopStart (default: the start).
      loopStart: seconds.optional(),
      loopEnd: seconds.optional(),
    }),
  ),
  events: z.partialRecord(z.enum([...SOUND_EVENTS, ...UI_SOUND_EVENTS]), name),
});
export type AudioJson = z.infer<typeof audioSchema>;

/**
 * Where each asset came from (`credits.json`, docs/pack-spec.md 11): one entry per file, with its
 * author, license and source. Every image the pack uses needs an entry (checked by `loadPack`).
 */
export const creditsSchema = z.object({
  assets: z.array(
    z.object({
      path: name,
      author: name,
      license: name,
      source: name,
      notes: z.string().optional(),
    }),
  ),
});

// ---- analysis.json (ADR-0031) ----

const exception = { room: z.string().min(1), note: z.string().min(1) };

/**
 * `analysis.json` (ADR-0031, A-4): settings of the reachability check (`pack-cli reach`) and the
 * places the pack means to be out of reach or one way. The game does not read it.
 */
export const analysisSchema = z.object({
  /** The feel profile to solve with. Default: the default of `feel.json`. */
  feelProfile: z.string().min(1).optional(),
  limits: z
    .object({
      /** Horizontal step of the search, in px. Default: an eighth of a tile. */
      xStepPx: z.int().positive().optional(),
      maxStages: z.int().positive().optional(),
      maxNodes: z.int().positive().optional(),
      maxSteps: z.int().positive().optional(),
    })
    .optional(),
  allow: z
    .object({
      /** Footholds meant to be out of reach: the room and one tile of the floor, with the reason. */
      unreached: z
        .array(z.object({ ...exception, col: z.int().nonnegative(), row: z.int().nonnegative() }))
        .optional(),
      /** Rooms meant to be never entered. */
      noEntry: z.array(z.object(exception)).optional(),
      /** Rooms the party is meant to be stuck in (no way back to the room the game starts in). */
      stuck: z.array(z.object(exception)).optional(),
    })
    .optional(),
});
export type AnalysisJson = z.infer<typeof analysisSchema>;
