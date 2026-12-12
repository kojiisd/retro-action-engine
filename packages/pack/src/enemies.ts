import type {
  BehaviorAction,
  BehaviorCondition,
  BehaviorSpec,
  CombatRules,
  EnemyDef,
} from '@retro-action-engine/core';
import type { z } from 'zod';
import { toFx } from './convert';
import type { IssueList } from './errors';
import type { combatSchema, enemiesSchema } from './schema/data';

type RawEnemy = z.infer<typeof enemiesSchema>['enemies'][number];
type Raw = Record<string, unknown> & { type: string };
type Where = ReadonlyArray<string | number>;

/** Steps that work as of M3-4a (ADR-0022); the others come with M3-4b. */
const LATER_ACTIONS = ['flee', 'jumpEvery', 'shootEvery', 'sineFloat', 'bounce', 'emit'];
const LATER_CONDITIONS = ['flag'];

interface Context {
  readonly file: string;
  readonly issues: IssueList;
  readonly frameOf: (atlas: string) => ReadonlySet<string> | undefined;
}

/** A number field of a step: `kind` px (a distance or a speed) or a whole count. */
function field(
  raw: Raw,
  key: string,
  kind: 'speed' | 'px' | 'ticks' | 'ratio',
  where: Where,
  ctx: Context,
): number | undefined {
  const value = raw[key];
  const ok =
    typeof value === 'number' &&
    Number.isFinite(value) &&
    (kind === 'ticks'
      ? Number.isInteger(value) && value >= 0
      : kind === 'ratio'
        ? value > 0 && value <= 1
        : value >= 0);
  if (!ok) {
    const what =
      kind === 'ticks'
        ? 'a whole number of ticks'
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
      return speed === undefined || range === undefined
        ? undefined
        : { type: 'chase', speed: toFx(speed), range };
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
          ? `"${raw.type}" is not supported yet (M3-4b)`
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
      ctx.issues.error(
        ctx.file,
        [...where, 'type'],
        LATER_CONDITIONS.includes(raw.type)
          ? `"${raw.type}" is not supported yet (M3-4b)`
          : `unknown condition "${raw.type}"`,
      );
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
): Record<string, EnemyDef> {
  const ctx: Context = { file, issues, frameOf };
  const out: Record<string, EnemyDef> = {};
  raw.forEach((e, i) => {
    const where = ['enemies', i];
    if (out[e.id] !== undefined)
      issues.error(file, [...where, 'id'], `enemy "${e.id}" is defined twice`);
    if (e.drops !== undefined)
      issues.error(file, [...where, 'drops'], 'drops are not supported yet (M3-4b)');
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

/** `rules.combat` as core reads it: knockback in Fx. */
export function convertCombat(raw: z.infer<typeof combatSchema>): CombatRules {
  const hurt = (h: z.infer<typeof combatSchema>['player']) => ({
    invulnTicks: h.invulnTicks,
    stunTicks: h.stunTicks,
    knockback: { x: toFx(h.knockback.x), y: toFx(h.knockback.y) },
  });
  return { swordDamage: raw.swordDamage, player: hurt(raw.player), enemy: hurt(raw.enemy) };
}
