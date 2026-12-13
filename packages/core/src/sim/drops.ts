import type { CollisionContext, CollisionGrid } from '../collision/grid';
import { moveBody } from '../collision/move';
import { nextU32 } from '../fx/rng';
import type { EnemyDef, PackRuntime } from '../runtime/pack';
import type { DropState, World } from '../world/world';
import { closedCells } from './blocking';
import { bodyRect, type Notice } from './gimmicks';
import type { FxRect } from './hitbox';
import { giveItem } from './items';

/**
 * What beaten enemies drop (ADR-0024): rolled with `World.rng` when one is beaten, falling with
 * `rules.drops`, picked up by the body, gone after a while or on entering a room.
 */

const NO_TAGS: ReadonlySet<string> = new Set();

/**
 * Rolls a beaten enemy's `drops` in order and drops the first that comes up at (`x`, `y`), its
 * feet. An enemy without `drops` does not touch the generator.
 */
export function dropFrom(world: World, runtime: PackRuntime, def: EnemyDef, x: number, y: number) {
  const rules = runtime.rules.drops;
  if (def.drops === undefined || rules === undefined) return;
  for (const d of def.drops) {
    if (nextU32(world) >>> 16 >= d.chance) continue;
    world.drops.push({
      seq: world.nextDropSeq++,
      itemId: d.itemId,
      x,
      y,
      vy: 0,
      untilTick: world.tick + rules.lifetimeTicks,
    });
    return;
  }
}

/** A drop's box, Fx: `rules.drops.box` standing on its bottom center. */
export function dropRect(runtime: PackRuntime, d: DropState): FxRect {
  const box = runtime.rules.drops?.box ?? { w: 0, h: 0 };
  return { x: d.x - (box.w >> 1), y: d.y - box.h, w: box.w, h: box.h };
}

/** Drops in the `movement` system, after the enemies: they fall and land like the body. */
export function moveDrops(world: World, runtime: PackRuntime, grid: CollisionGrid): void {
  const rules = runtime.rules.drops;
  if (world.drops.length === 0 || rules === undefined) return;
  const blocked = closedCells(world, runtime);
  const context: CollisionContext = {
    abilityTags: NO_TAGS,
    ...(blocked === undefined ? {} : { blocked }),
  };
  for (const d of world.drops) {
    const body = {
      x: d.x,
      y: d.y,
      vx: 0,
      vy: Math.min(d.vy + rules.gravity, rules.maxFallSpeed),
      w: rules.box.w,
      h: rules.box.h,
      ox: -(rules.box.w >> 1),
      oy: -rules.box.h,
    };
    moveBody(grid, body, context);
    d.x = body.x;
    d.y = body.y;
    d.vy = body.vy;
  }
}

/**
 * Picking up in the `interaction` system, after the enemies and before HP: a drop the body
 * touches is taken. One with `heal` gives the active character HP (up to its maximum, not when it
 * is down); any other goes to the inventory, with a notice.
 */
export function pickupDrops(world: World, runtime: PackRuntime, notices: Notice[]): void {
  if (world.drops.length === 0 || world.party.members.length === 0) return;
  const body = bodyRect(world);
  world.drops = world.drops.filter((d) => {
    const r = dropRect(runtime, d);
    if (
      !(body.x < r.x + r.w && r.x < body.x + body.w && body.y < r.y + r.h && r.y < body.y + body.h)
    )
      return true;
    const item = runtime.items?.[d.itemId];
    if (item?.heal !== undefined) {
      const party = world.party;
      const i = party.activeIndex;
      const hp = party.hp[i];
      const max = runtime.characters[party.members[i] as string]?.hp?.max;
      if (hp !== undefined && hp > 0 && max !== undefined) {
        party.hp[i] = Math.min(max, hp + item.heal);
      }
    } else {
      const count = giveItem(world, runtime, d.itemId, 1);
      // A full stack leaves it lying there.
      if (count === 0) return true;
      notices.push({ kind: 'pickup', itemId: d.itemId, count });
    }
    return false;
  });
}

/** Drops in the `timers` system: gone once the next tick reaches their `untilTick`. */
export function dropTimerStep(world: World): void {
  if (world.drops.length === 0) return;
  world.drops = world.drops.filter((d) => world.tick + 1 < d.untilTick);
}

/** Whether a drop is drawn this tick: it blinks every four ticks in its last `blinkTicks`. */
export function dropVisible(world: World, runtime: PackRuntime, d: DropState): boolean {
  const blink = runtime.rules.drops?.blinkTicks ?? 0;
  return d.untilTick - world.tick > blink || ((world.tick >> 2) & 1) === 0;
}
