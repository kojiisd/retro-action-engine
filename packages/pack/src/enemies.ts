import type {
  BehaviorAction,
  BehaviorCondition,
  BehaviorSpec,
  CombatRules,
  DropRules,
  EnemyDef,
  ProjectileDef,
} from '@retro-action-engine/core';
import type { z } from 'zod';
import { toFx } from './convert';
import type { IssueList } from './errors';
import type { combatSchema, dropRulesSchema, enemiesSchema } from './schema/data';

type RawEnemy = z.infer<typeof enemiesSchema>['enemies'][number];
type Raw = Record<string, unknown> & { type: string };
type Where = ReadonlyArray<string | number>;

/** Steps that come later: shooting comes with M3-4c (ADR-0024). */
const LATER_ACTIONS: readonly string[] = [];

interface Context {
  readonly file: string;
  readonly issues: IssueList;
  readonly frameOf: (atlas: string) => ReadonlySet<string> | undefined;
  /** Names in `events.json` (ADR-0024). */
  readonly events: ReadonlySet<string>;
  /** Ids in `items.json`. */
  readonly items: ReadonlySet<string>;
  /** Ids in the file's `projectiles` (ADR-0026). */
  readonly projectiles: ReadonlySet<string>;
}

/** A number field of a step: `kind` px (a distance or a speed) or a whole count. */
function field(
  raw: Raw,
  key: string,
  kind: 'speed' | 'px' | 'ticks' | 'period' | 'ratio',
  where: Where,
  ctx: Context,
): number | undefined {
  const value = raw[key];
  const ok =
    typeof value === 'number' &&
    Number.isFinite(value) &&
    (kind === 'ticks'
      ? Number.isInteger(value) && value >= 0
      : kind === 'period'
        ? Number.isInteger(value) && value >= 1
        : kind === 'ratio'
          ? value > 0 && value <= 1
          : value >= 0);
  if (!ok) {
    const what =
      kind === 'ticks'
        ? 'a whole number of ticks'
        : kind === 'period'
          ? 'a whole number of ticks, 1 or more'
          : kind === 'ratio'
            ? 'a ratio above 0, at most 1'
            : 'a number of px, 0 or more';
    ctx.issues.error(ctx.file, [...where, key], `${key} must be ${what}`);
    return undefined;
  }
  return value as number;
}

function action(
  raw: Raw,
  where: Where,
  ctx: Context,
  anims: ReadonlySet<string>,
): BehaviorAction | undefined {
  switch (raw.type) {
    case 'idle':
    case 'turnAtEdge':
    case 'turnAtWall':
    case 'faceTarget':
      return { type: raw.type };
    case 'patrol': {
      const speed = field(raw, 'speed', 'speed', where, ctx);
      return speed === undefined ? undefined : { type: 'patrol', speed: toFx(speed) };
    }
    case 'chase': {
      const speed = field(raw, 'speed', 'speed', where, ctx);
      const range = field(raw, 'range', 'px', where, ctx);
      const axis = raw.axis;
      if (axis !== undefined && axis !== 'x' && axis !== 'both') {
        ctx.issues.error(ctx.file, [...where, 'axis'], 'axis must be "x" or "both"');
        return undefined;
      }
      return speed === undefined || range === undefined
        ? undefined
        : { type: 'chase', speed: toFx(speed), range, ...(axis === 'both' ? { axis } : {}) };
    }
    case 'flee': {
      const speed = field(raw, 'speed', 'speed', where, ctx);
      const range = field(raw, 'range', 'px', where, ctx);
      return speed === undefined || range === undefined
        ? undefined
        : { type: 'flee', speed: toFx(speed), range };
    }
    case 'jumpEvery': {
      const ticks = field(raw, 'ticks', 'period', where, ctx);
      const velocity = field(raw, 'velocity', 'speed', where, ctx);
      return ticks === undefined || velocity === undefined
        ? undefined
        : { type: 'jumpEvery', ticks, velocity: toFx(velocity) };
    }
    case 'bounce': {
      const velocity = field(raw, 'velocity', 'speed', where, ctx);
      return velocity === undefined ? undefined : { type: 'bounce', velocity: toFx(velocity) };
    }
    case 'sineFloat': {
      const amplitude = field(raw, 'amplitude', 'px', where, ctx);
      const periodTicks = field(raw, 'periodTicks', 'period', where, ctx);
      const table = raw.table;
      const tableOk =
        Array.isArray(table) &&
        table.length >= 2 &&
        table.every((v) => Number.isInteger(v) && v >= -256 && v <= 256);
      if (!tableOk) {
        ctx.issues.error(
          ctx.file,
          [...where, 'table'],
          'table must be 2 or more whole numbers from -256 to 256 (one period)',
        );
      }
      return amplitude === undefined || periodTicks === undefined || !tableOk
        ? undefined
        : { type: 'sineFloat', amplitude: toFx(amplitude), periodTicks, table: table as number[] };
    }
    case 'shootEvery': {
      const ticks = field(raw, 'ticks', 'period', where, ctx);
      const projectile = raw.projectile;
      const direction = raw.direction;
      const known = typeof projectile === 'string' && ctx.projectiles.has(projectile);
      if (!known) {
        ctx.issues.error(
          ctx.file,
          [...where, 'projectile'],
          `projectile "${String(projectile)}" is not in projectiles`,
        );
      }
      const aimed = direction === 'facing' || direction === 'player';
      if (!aimed) {
        ctx.issues.error(
          ctx.file,
          [...where, 'direction'],
          'direction must be "facing" or "player"',
        );
      }
      return ticks === undefined || !known || !aimed
        ? undefined
        : {
            type: 'shootEvery',
            ticks,
            projectile: projectile as string,
            direction: direction as 'facing' | 'player',
          };
    }
    case 'emit': {
      const event = raw.event;
      if (typeof event !== 'string' || !ctx.events.has(event)) {
        ctx.issues.error(
          ctx.file,
          [...where, 'event'],
          `event "${String(event)}" is not in events.json`,
        );
        return undefined;
      }
      return { type: 'emit', event };
    }
    case 'setAnim': {
      const name = raw.name;
      if (typeof name !== 'string' || !anims.has(name)) {
        ctx.issues.error(
          ctx.file,
          [...where, 'name'],
          `animation "${String(name)}" is not defined`,
        );
        return undefined;
      }
      return { type: 'setAnim', name };
    }
    default:
      ctx.issues.error(
        ctx.file,
        [...where, 'type'],
        LATER_ACTIONS.includes(raw.type)
          ? `"${raw.type}" is not supported yet (M3-4c)`
          : `unknown action "${raw.type}"`,
      );
      return undefined;
  }
}

function condition(raw: Raw, where: Where, ctx: Context): BehaviorCondition | undefined {
  switch (raw.type) {
    case 'always':
    case 'onGround':
    case 'touchingWall':
    case 'hit':
      return { type: raw.type };
    case 'playerWithin':
    case 'playerBeyond': {
      const px = field(raw, 'px', 'px', where, ctx);
      return px === undefined ? undefined : { type: raw.type, px };
    }
    case 'timer': {
      const ticks = field(raw, 'ticks', 'ticks', where, ctx);
      return ticks === undefined ? undefined : { type: 'timer', ticks };
    }
    case 'hpBelow': {
      const ratio = field(raw, 'ratio', 'ratio', where, ctx);
      return ratio === undefined
        ? undefined
        : { type: 'hpBelow', permille: Math.round(ratio * 1000) };
    }
    case 'flag': {
      const key = raw.key;
      const equals = raw.equals;
      const keyOk = typeof key === 'string' && key.length > 0;
      const equalsOk = typeof equals === 'boolean' || Number.isInteger(equals);
      if (!keyOk) ctx.issues.error(ctx.file, [...where, 'key'], 'key must be a flag name');
      if (!equalsOk) {
        ctx.issues.error(
          ctx.file,
          [...where, 'equals'],
          'equals must be true, false or a whole number',
        );
      }
      return keyOk && equalsOk
        ? { type: 'flag', key: key as string, equals: equals as boolean | number }
        : undefined;
    }
    case 'not': {
      const inner = raw.condition;
      if (typeof inner !== 'object' || inner === null || typeof (inner as Raw).type !== 'string') {
        ctx.issues.error(ctx.file, [...where, 'condition'], 'not needs a condition');
        return undefined;
      }
      const c = condition(inner as Raw, [...where, 'condition'], ctx);
      return c === undefined ? undefined : { type: 'not', condition: c };
    }
    case 'all':
    case 'any': {
      const list = raw.conditions;
      if (!Array.isArray(list) || list.length === 0) {
        ctx.issues.error(ctx.file, [...where, 'conditions'], `${raw.type} needs conditions`);
        return undefined;
      }
      const out: BehaviorCondition[] = [];
      list.forEach((item, i) => {
        if (typeof item !== 'object' || item === null || typeof (item as Raw).type !== 'string') {
          ctx.issues.error(ctx.file, [...where, 'conditions', i], 'not a condition');
          return;
        }
        const c = condition(item as Raw, [...where, 'conditions', i], ctx);
        if (c !== undefined) out.push(c);
      });
      return out.length === list.length ? { type: raw.type, conditions: out } : undefined;
    }
    default:
      ctx.issues.error(ctx.file, [...where, 'type'], `unknown condition "${raw.type}"`);
      return undefined;
  }
}

function behavior(
  raw: RawEnemy['behavior'],
  where: Where,
  ctx: Context,
  anims: ReadonlySet<string>,
): BehaviorSpec {
  const names = new Set(Object.keys(raw.states));
  if (!names.has(raw.initial)) {
    ctx.issues.error(ctx.file, [...where, 'initial'], `state "${raw.initial}" is not defined`);
  }
  const states: Record<string, BehaviorSpec['states'][string]> = {};
  for (const [stateName, state] of Object.entries(raw.states)) {
    const at = [...where, 'states', stateName];
    const actions = state.actions.flatMap((a, i) => {
      const step = action(a as Raw, [...at, 'actions', i], ctx, anims);
      return step === undefined ? [] : [step];
    });
    const transitions = state.transitions.flatMap((t, i) => {
      const tAt = [...at, 'transitions', i];
      if (!names.has(t.to))
        ctx.issues.error(ctx.file, [...tAt, 'to'], `state "${t.to}" is not defined`);
      const when = condition(t.when as Raw, [...tAt, 'when'], ctx);
      return when === undefined ? [] : [{ when, to: t.to }];
    });
    states[stateName] = { actions, transitions };
  }
  return { initial: raw.initial, states };
}

/** `enemies.json` as core reads it (ADR-0022): px to Fx, steps checked. */
export function convertEnemies(
  raw: readonly RawEnemy[],
  file: string,
  frameOf: Context['frameOf'],
  issues: IssueList,
  known: {
    readonly events: ReadonlySet<string>;
    readonly items: ReadonlySet<string>;
    readonly projectiles: ReadonlySet<string>;
  },
): Record<string, EnemyDef> {
  const ctx: Context = { file, issues, frameOf, ...known };
  const out: Record<string, EnemyDef> = {};
  raw.forEach((e, i) => {
    const where = ['enemies', i];
    if (out[e.id] !== undefined)
      issues.error(file, [...where, 'id'], `enemy "${e.id}" is defined twice`);
    e.drops?.forEach((d, di) => {
      if (!known.items.has(d.itemId)) {
        issues.error(file, [...where, 'drops', di, 'itemId'], `item "${d.itemId}" is not defined`);
      }
    });
    const anims = new Set(Object.keys(e.sprite.animations));
    if (!anims.has('idle')) {
      issues.error(file, [...where, 'sprite', 'animations'], 'an "idle" animation is required');
    }
    const frames = frameOf(e.sprite.atlas);
    if (frames === undefined) {
      issues.error(
        file,
        [...where, 'sprite', 'atlas'],
        `atlas "${e.sprite.atlas}" is not listed in pack.json files.atlases`,
      );
    } else {
      for (const [animName, anim] of Object.entries(e.sprite.animations)) {
        anim.frames.forEach((f, fi) => {
          if (!frames.has(f.frame)) {
            issues.error(
              file,
              [...where, 'sprite', 'animations', animName, 'frames', fi, 'frame'],
              `frame "${f.frame}" is not in atlas "${e.sprite.atlas}"`,
            );
          }
        });
      }
    }
    if (e.defeatEffect !== undefined) {
      const effect = e.defeatEffect;
      const at = [...where, 'defeatEffect'];
      const effectFrames = frameOf(effect.atlas);
      if (effectFrames === undefined) {
        issues.error(
          file,
          [...at, 'atlas'],
          `atlas "${effect.atlas}" is not listed in pack.json files.atlases`,
        );
      } else {
        effect.frames.forEach((f, fi) => {
          if (!effectFrames.has(f.frame)) {
            issues.error(
              file,
              [...at, 'frames', fi, 'frame'],
              `frame "${f.frame}" is not in atlas "${effect.atlas}"`,
            );
          }
        });
      }
    }
    out[e.id] = {
      id: e.id,
      hp: e.hp,
      damage: e.damage,
      collider: {
        w: toFx(e.collider.w),
        h: toFx(e.collider.h),
        ox: toFx(e.collider.ox),
        oy: toFx(e.collider.oy),
      },
      sprite: {
        atlas: e.sprite.atlas,
        animations: Object.fromEntries(
          Object.entries(e.sprite.animations).map(([k, a]) => [
            k,
            { loop: a.loop, frames: a.frames.map((f) => ({ frame: f.frame, ticks: f.ticks })) },
          ]),
        ),
      },
      behavior: behavior(e.behavior, [...where, 'behavior'], ctx, anims),
      ...(e.fall === undefined
        ? {}
        : { fall: { gravity: toFx(e.fall.gravity), maxFallSpeed: toFx(e.fall.maxFallSpeed) } }),
      // The chance out of 65536, rounded: core compares whole numbers (ADR-0024).
      ...(e.drops === undefined
        ? {}
        : {
            drops: e.drops.map((d) => ({
              itemId: d.itemId,
              chance: Math.round(d.chance * 65536),
            })),
          }),
      ...(e.defeatEffect === undefined
        ? {}
        : {
            defeatEffect: {
              atlas: e.defeatEffect.atlas,
              frames: e.defeatEffect.frames.map((f) => ({ frame: f.frame, ticks: f.ticks })),
            },
          }),
    };
  });
  return out;
}

/** The file's `projectiles` as core reads them (ADR-0026): px to Fx, frames checked. */
export function convertProjectiles(
  raw: NonNullable<z.infer<typeof enemiesSchema>['projectiles']>,
  file: string,
  frameOf: Context['frameOf'],
  issues: IssueList,
): Record<string, ProjectileDef> {
  const out: Record<string, ProjectileDef> = {};
  raw.forEach((p, i) => {
    const where = ['projectiles', i];
    if (out[p.id] !== undefined) {
      issues.error(file, [...where, 'id'], `projectile "${p.id}" is defined twice`);
    }
    const frames = frameOf(p.sprite.atlas);
    if (frames === undefined) {
      issues.error(
        file,
        [...where, 'sprite', 'atlas'],
        `atlas "${p.sprite.atlas}" is not listed in pack.json files.atlases`,
      );
    } else {
      p.sprite.frames.forEach((f, fi) => {
        if (!frames.has(f.frame)) {
          issues.error(
            file,
            [...where, 'sprite', 'frames', fi, 'frame'],
            `frame "${f.frame}" is not in atlas "${p.sprite.atlas}"`,
          );
        }
      });
    }
    out[p.id] = {
      id: p.id,
      speed: toFx(p.speed),
      damage: p.damage,
      box: { w: toFx(p.box.w), h: toFx(p.box.h) },
      lifetimeTicks: p.lifetimeTicks,
      sprite: {
        atlas: p.sprite.atlas,
        frames: p.sprite.frames.map((f) => ({ frame: f.frame, ticks: f.ticks })),
      },
    };
  });
  return out;
}

/** `rules.drops` as core reads it (ADR-0024): px to Fx. */
export function convertDropRules(raw: z.infer<typeof dropRulesSchema>): DropRules {
  return {
    gravity: toFx(raw.gravity),
    maxFallSpeed: toFx(raw.maxFallSpeed),
    box: { w: toFx(raw.box.w), h: toFx(raw.box.h) },
    lifetimeTicks: raw.lifetimeTicks,
    blinkTicks: raw.blinkTicks,
  };
}

/** `rules.combat` as core reads it: knockback in Fx. */
export function convertCombat(raw: z.infer<typeof combatSchema>): CombatRules {
  const hurt = (h: z.infer<typeof combatSchema>['player']) => ({
    invulnTicks: h.invulnTicks,
    stunTicks: h.stunTicks,
    knockback: { x: toFx(h.knockback.x), y: toFx(h.knockback.y) },
  });
  return { swordDamage: raw.swordDamage, player: hurt(raw.player), enemy: hurt(raw.enemy) };
}
