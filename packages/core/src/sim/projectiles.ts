import type { CollisionContext, CollisionGrid } from '../collision/grid';
import { moveBody } from '../collision/move';
import { fx, toPxFloor } from '../fx/fx';
import type { BehaviorAction, PackRuntime, ProjectileDef } from '../runtime/pack';
import type { EnemyState, ProjectileState, World } from '../world/world';
import { closedCells } from './blocking';
import { bodyRect } from './gimmicks';
import { attackHitbox, type FxRect } from './hitbox';

/**
 * Projectiles (ADR-0026): shot by an enemy's `shootEvery`, straight on until they hit a wall,
 * the body or the sword, or their time is up. Not tied to the enemy that shot them.
 */

const NO_TAGS: ReadonlySet<string> = new Set();

/** 1/sqrt(2) in Fx, for the diagonal directions (ADR-0026; no square roots in core). */
const DIAGONAL = 181;

const overlaps = (a: FxRect, b: FxRect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function defOf(runtime: PackRuntime, p: ProjectileState): ProjectileDef | undefined {
  return runtime.projectiles?.[p.projectileId];
}

/** A projectile's box, Fx: its `box` centered on it. */
export function projectileRect(runtime: PackRuntime, p: ProjectileState): FxRect {
  const box = defOf(runtime, p)?.box ?? { w: 0, h: 0 };
  return { x: p.x - (box.w >> 1), y: p.y - (box.h >> 1), w: box.w, h: box.h };
}

/**
 * `shootEvery` (ADR-0026): from the center of the enemy's box (`from`, Fx), ahead or in one of
 * eight directions towards the body's center.
 */
export function shoot(
  world: World,
  runtime: PackRuntime,
  e: EnemyState,
  a: Extract<BehaviorAction, { type: 'shootEvery' }>,
  from: FxRect,
): void {
  const def = runtime.projectiles?.[a.projectile];
  if (def === undefined) return;
  const x = from.x + (from.w >> 1);
  const y = from.y + (from.h >> 1);
  let vx = e.facing * def.speed;
  let vy = 0;
  if (a.direction === 'player') {
    const body = bodyRect(world);
    const dx = body.x + (body.w >> 1) - x;
    const dy = body.y + (body.h >> 1) - y;
    const ax = Math.abs(dx);
    const ay = Math.abs(dy);
    const sx = dx < 0 ? -1 : 1;
    const sy = dy < 0 ? -1 : 1;
    if (ax > 2 * ay) {
      vx = sx * def.speed;
    } else if (ay > 2 * ax) {
      vx = 0;
      vy = sy * def.speed;
    } else {
      const d = fx.mul(def.speed, DIAGONAL);
      vx = sx * d;
      vy = sy * d;
    }
  }
  world.projectiles.push({
    seq: world.nextProjectileSeq++,
    projectileId: def.id,
    x,
    y,
    vx,
    vy,
    bornTick: world.tick,
    untilTick: world.tick + def.lifetimeTicks,
  });
}

/**
 * Projectiles in the `movement` system, after the drops: straight on, gone on touching a wall, a
 * floor or a ceiling (closed gimmicks too; one-way floors let them through).
 */
export function moveProjectiles(world: World, runtime: PackRuntime, grid: CollisionGrid): void {
  if (world.projectiles.length === 0) return;
  const blocked = closedCells(world, runtime);
  const context: CollisionContext = {
    abilityTags: NO_TAGS,
    ignoreOneway: true,
    ...(blocked === undefined ? {} : { blocked }),
  };
  world.projectiles = world.projectiles.filter((p) => {
    const box = defOf(runtime, p)?.box ?? { w: 0, h: 0 };
    const body = {
      x: p.x,
      y: p.y,
      vx: p.vx,
      vy: p.vy,
      w: box.w,
      h: box.h,
      ox: -(box.w >> 1),
      oy: -(box.h >> 1),
    };
    moveBody(grid, body, context);
    p.x = body.x;
    p.y = body.y;
    // Stopped on an axis it was moving along: it hit something. (Lying flat on a floor while
    // flying across it is not a hit.)
    return !((p.vx !== 0 && body.vx === 0) || (p.vy !== 0 && body.vy === 0));
  });
}

/**
 * Projectiles in the `interaction` system, after the enemies on the body: the sword clears those
 * it touches; one touching the body hits it (as an enemy does, ADR-0022) and is gone. While the
 * body cannot be hurt they pass through. Returns the damage and where the hit came from, for the
 * caller to apply (`hurtBody`), or undefined.
 */
export function projectileHits(
  world: World,
  runtime: PackRuntime,
): { readonly damage: number; readonly fromX: number; readonly sameX: number } | undefined {
  if (world.projectiles.length === 0 || world.party.members.length === 0) return undefined;
  const sword = attackHitbox(world, runtime);
  if (sword !== undefined) {
    world.projectiles = world.projectiles.filter(
      (p) => !overlaps(sword, projectileRect(runtime, p)),
    );
  }
  if (world.tick < world.controller.invulnUntilTick) return undefined;
  const body = bodyRect(world);
  const hit = world.projectiles.find((p) => overlaps(body, projectileRect(runtime, p)));
  if (hit === undefined) return undefined;
  world.projectiles = world.projectiles.filter((p) => p !== hit);
  return {
    damage: defOf(runtime, hit)?.damage ?? 0,
    fromX: hit.x,
    sameX: hit.vx < 0 ? -1 : 1,
  };
}

/** Projectiles in the `timers` system: gone once the next tick reaches their `untilTick`. */
export function projectileTimerStep(world: World): void {
  if (world.projectiles.length === 0) return;
  world.projectiles = world.projectiles.filter((p) => world.tick + 1 < p.untilTick);
}

/** Sprite ids of projectiles: `PROJECTILE_ID_BASE - seq`, apart from drops and effects. */
const PROJECTILE_ID_BASE = -4_000_000;

/**
 * What the renderer draws for the projectiles (ADR-0026): their frames in a loop from the tick
 * they were shot, flipped when going left. `output` runs after the tick was counted.
 */
export function projectileSprites(world: World, runtime: PackRuntime, teleported: boolean) {
  return world.projectiles.flatMap((p) => {
    const def = defOf(runtime, p);
    if (def === undefined || def.sprite.frames.length === 0) return [];
    const cycle = def.sprite.frames.reduce((sum, f) => sum + f.ticks, 0);
    let t = cycle > 0 ? (world.tick - 1 - p.bornTick) % cycle : 0;
    let frame = def.sprite.frames[0] as { frame: string; ticks: number };
    for (const f of def.sprite.frames) {
      frame = f;
      if (t < f.ticks) break;
      t -= f.ticks;
    }
    // Drawn at its bottom center, like every sprite.
    const box = def.box;
    return [
      {
        id: PROJECTILE_ID_BASE - p.seq,
        atlas: def.sprite.atlas,
        frame: frame.frame,
        x: toPxFloor(p.x),
        y: toPxFloor(p.y + (box.h >> 1)),
        flipX: p.vx < 0,
        depth: 0,
        visible: true,
        teleported: teleported || world.tick - 1 === p.bornTick,
      },
    ];
  });
}
