import { type CollisionContext, type CollisionGrid, solidAt } from '../collision/grid';
import { CONTACT_GROUNDED, CONTACT_WALL, moveBody } from '../collision/move';
import { fx, toPxFloor } from '../fx/fx';
import type {
  BehaviorAction,
  BehaviorCondition,
  CombatRules,
  EnemyDef,
  HurtRules,
  PackRuntime,
} from '../runtime/pack';
import { type EnemyState, NEVER, type World } from '../world/world';
import { closedCells } from './blocking';
import { isActive } from './camera';
import { dropFrom } from './drops';
import { eventConditionHolds, fireEvent } from './events';
import { bodyRect, type Notice } from './gimmicks';
import { attackHitbox, type FxRect } from './hitbox';
import { shoot } from './projectiles';
import type { TickFacts } from './sounds';

/**
 * Enemies (ADR-0022): placed again on entering a room, a state machine each (ADR-0005), moved
 * like the body, hit by the sword, and hurting the body on touch. Walked in ascending id order.
 */

const NO_TAGS: ReadonlySet<string> = new Set();

const overlaps = (a: FxRect, b: FxRect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export function defOf(runtime: PackRuntime, e: EnemyState): EnemyDef {
  const def = runtime.enemies?.[e.enemyId];
  if (def === undefined) throw new RangeError(`enemy "${e.enemyId}" is not defined`);
  return def;
}

/** An enemy's box, Fx. */
export function enemyRect(world: World, id: number): FxRect {
  const s = world.entities;
  const slot = s.slotOf(id);
  return {
    x: (s.x[slot] as number) + (s.colOx[slot] as number),
    y: (s.y[slot] as number) + (s.colOy[slot] as number),
    w: s.colW[slot] as number,
    h: s.colH[slot] as number,
  };
}

const centerX = (r: FxRect) => r.x + (r.w >> 1);
const centerY = (r: FxRect) => r.y + (r.h >> 1);

export function pxRect(r: FxRect) {
  const x = toPxFloor(r.x);
  const y = toPxFloor(r.y);
  return { x, y, w: toPxFloor(r.x + r.w - 1) - x + 1, h: toPxFloor(r.y + r.h - 1) - y + 1 };
}

/**
 * Removes the enemies of the room left and places the room's (ADR-0022): on every room entry,
 * so enemies beaten come back. The party entity stays.
 */
export function placeEnemies(world: World, runtime: PackRuntime, roomId: string): void {
  for (const e of world.enemies) world.entities.destroy(e.id);
  world.entities.compact();
  world.enemies = [];
  // The effects of enemies beaten in the room before go with them (ADR-0022 revision), and so
  // does what they dropped (ADR-0024).
  world.effects = [];
  world.drops = [];
  // Projectiles in flight go too (ADR-0026).
  world.projectiles = [];
  for (const p of runtime.rooms[roomId]?.enemies ?? []) {
    const def = runtime.enemies?.[p.enemyId];
    if (def === undefined) throw new RangeError(`enemy "${p.enemyId}" is not defined`);
    const id = world.entities.create({ x: p.x, y: p.y, collider: def.collider });
    world.enemies.push({
      id,
      enemyId: def.id,
      state: def.behavior.initial,
      stateSince: world.tick,
      hp: def.hp,
      facing: p.facing < 0 ? -1 : 1,
      invulnUntilTick: NEVER,
      stunUntilTick: NEVER,
      lastSwing: NEVER,
      hitTick: NEVER,
      anim: { name: 'idle', frame: 0, ticks: 0 },
    });
  }
}

/** The party body's center relative to an enemy's: [dx, dy], px. */
function toPlayer(world: World, e: EnemyState): [number, number] {
  const body = bodyRect(world);
  const own = enemyRect(world, e.id);
  return [
    toPxFloor(centerX(body)) - toPxFloor(centerX(own)),
    toPxFloor(centerY(body)) - toPxFloor(centerY(own)),
  ];
}

/** Chebyshev distance to the party body, px (no square roots, ADR-0022). */
function distance(world: World, e: EnemyState): number {
  const [dx, dy] = toPlayer(world, e);
  return Math.max(Math.abs(dx), Math.abs(dy));
}

function holds(world: World, runtime: PackRuntime, e: EnemyState, c: BehaviorCondition): boolean {
  const s = world.entities;
  const contact = s.contact[s.slotOf(e.id)] as number;
  switch (c.type) {
    case 'always':
      return true;
    case 'playerWithin':
      return distance(world, e) <= c.px;
    case 'playerBeyond':
      return distance(world, e) > c.px;
    case 'timer':
      return world.tick - e.stateSince >= c.ticks;
    case 'onGround':
      return (contact & CONTACT_GROUNDED) !== 0;
    case 'touchingWall':
      return (contact & CONTACT_WALL) !== 0;
    case 'hit':
      return e.hitTick === world.tick - 1;
    case 'hpBelow':
      return e.hp * 1000 < c.permille * defOf(runtime, e).hp;
    case 'flag':
      return eventConditionHolds(world, { flag: c.key, is: c.equals });
    case 'not':
      return !holds(world, runtime, e, c.condition);
    case 'all':
      return c.conditions.every((x) => holds(world, runtime, e, x));
    case 'any':
      return c.conditions.some((x) => holds(world, runtime, e, x));
  }
}

/** Whether the floor goes on one pixel ahead of the leading edge, under the feet. */
function floorAhead(
  grid: CollisionGrid,
  world: World,
  e: EnemyState,
  context: CollisionContext,
): boolean {
  const r = enemyRect(world, e.id);
  const T = grid.tileSize;
  const aheadPx = e.facing > 0 ? toPxFloor(r.x + r.w - 1) + 1 : toPxFloor(r.x) - 1;
  const feetPx = toPxFloor(r.y + r.h);
  const kind = solidAt(grid, Math.floor(aheadPx / T), Math.floor(feetPx / T), context);
  return kind === 'full' || kind === 'oneway';
}

/** `sineFloat`'s offset at phase `k` of the period, Fx (ADR-0024). */
function floatOffset(a: Extract<BehaviorAction, { type: 'sineFloat' }>, k: number): number {
  const n = a.table.length;
  const value = a.table[Math.floor((k * n) / a.periodTicks) % n] as number;
  return fx.mul(a.amplitude, value);
}

function act(
  world: World,
  runtime: PackRuntime,
  e: EnemyState,
  a: BehaviorAction,
  grid: CollisionGrid,
  context: CollisionContext,
  notices: Notice[],
): void {
  const s = world.entities;
  const slot = s.slotOf(e.id);
  const turn = () => {
    e.facing = -e.facing;
    s.vx[slot] = -(s.vx[slot] as number);
  };
  switch (a.type) {
    case 'idle':
      s.vx[slot] = 0;
      return;
    case 'patrol':
      s.vx[slot] = e.facing * a.speed;
      return;
    case 'turnAtWall':
      if (((s.contact[slot] as number) & CONTACT_WALL) !== 0) turn();
      return;
    case 'turnAtEdge':
      if (
        ((s.contact[slot] as number) & CONTACT_GROUNDED) !== 0 &&
        !floorAhead(grid, world, e, context)
      ) {
        turn();
      }
      return;
    case 'chase': {
      const [dx, dy] = toPlayer(world, e);
      if (distance(world, e) > a.range) {
        s.vx[slot] = 0;
        return;
      }
      if (dx !== 0) e.facing = dx < 0 ? -1 : 1;
      s.vx[slot] = dx === 0 ? 0 : e.facing * a.speed;
      // Up and down too (ADR-0024): the same speed on each axis, no square roots.
      if (a.axis === 'both') s.vy[slot] = dy === 0 ? 0 : dy < 0 ? -a.speed : a.speed;
      return;
    }
    case 'faceTarget': {
      const [dx] = toPlayer(world, e);
      if (dx !== 0) e.facing = dx < 0 ? -1 : 1;
      return;
    }
    case 'setAnim':
      if (e.anim.name !== a.name) e.anim = { name: a.name, frame: 0, ticks: 0 };
      return;
    case 'flee': {
      if (distance(world, e) > a.range) {
        s.vx[slot] = 0;
        return;
      }
      const [dx] = toPlayer(world, e);
      if (dx !== 0) e.facing = dx < 0 ? 1 : -1;
      s.vx[slot] = e.facing * a.speed;
      return;
    }
    case 'jumpEvery': {
      const elapsed = world.tick - e.stateSince;
      if (
        elapsed > 0 &&
        elapsed % a.ticks === 0 &&
        ((s.contact[slot] as number) & CONTACT_GROUNDED) !== 0
      ) {
        s.vy[slot] = -a.velocity;
      }
      return;
    }
    case 'bounce':
      if (((s.contact[slot] as number) & CONTACT_GROUNDED) !== 0) s.vy[slot] = -a.velocity;
      return;
    case 'sineFloat': {
      const k = (world.tick - e.stateSince) % a.periodTicks;
      const next = k + 1 === a.periodTicks ? 0 : k + 1;
      // Added, so that it bobs on top of a `chase` up and down (ADR-0024).
      s.vy[slot] = (s.vy[slot] as number) + floatOffset(a, next) - floatOffset(a, k);
      return;
    }
    case 'emit':
      if (world.tick === e.stateSince) fireEvent(world, runtime, a.event, notices);
      return;
    case 'shootEvery': {
      const elapsed = world.tick - e.stateSince;
      if (elapsed > 0 && elapsed % a.ticks === 0)
        shoot(world, runtime, e, a, enemyRect(world, e.id));
      return;
    }
  }
}

/** The collision context of enemies: no ability tags, closed gimmicks are walls. */
function enemyContext(world: World, runtime: PackRuntime): CollisionContext {
  const blocked = closedCells(world, runtime);
  return { abilityTags: NO_TAGS, ...(blocked === undefined ? {} : { blocked }) };
}

/** Whether an enemy is near enough the view to move (ADR-0009, ADR-0022). */
function active(world: World, runtime: PackRuntime, e: EnemyState): boolean {
  return isActive(world, runtime, pxRect(enemyRect(world, e.id)));
}

/**
 * The `behavior` system (ADR-0022): for each active enemy not knocked back, the first transition
 * that holds, then the state's actions; then its fall.
 */
export function behaviorStep(
  world: World,
  runtime: PackRuntime,
  grid: CollisionGrid,
  notices: Notice[],
): void {
  if (world.enemies.length === 0) return;
  const context = enemyContext(world, runtime);
  const t = world.tick;
  for (const e of world.enemies) {
    if (!active(world, runtime, e)) continue;
    const def = defOf(runtime, e);
    const s = world.entities;
    const slot = s.slotOf(e.id);
    // Without `fall` the vertical speed is the behavior's alone: 0 unless an action sets it
    // (`sineFloat`, ADR-0024).
    if (def.fall === undefined) s.vy[slot] = 0;
    if (t >= e.stunUntilTick) {
      const state = def.behavior.states[e.state];
      const next = state?.transitions.find((tr) => holds(world, runtime, e, tr.when));
      if (next !== undefined) {
        e.state = next.to;
        e.stateSince = t;
      }
      for (const a of def.behavior.states[e.state]?.actions ?? []) {
        act(world, runtime, e, a, grid, context, notices);
      }
    }
    if (def.fall !== undefined) {
      s.vy[slot] = Math.min((s.vy[slot] as number) + def.fall.gravity, def.fall.maxFallSpeed);
    }
  }
}

/** Enemies in the `movement` system: the active ones move like the body. */
export function moveEnemies(world: World, runtime: PackRuntime, grid: CollisionGrid): void {
  if (world.enemies.length === 0) return;
  const context = enemyContext(world, runtime);
  const s = world.entities;
  for (const e of world.enemies) {
    if (!active(world, runtime, e)) continue;
    const slot = s.slotOf(e.id);
    const body = {
      x: s.x[slot] as number,
      y: s.y[slot] as number,
      vx: s.vx[slot] as number,
      vy: s.vy[slot] as number,
      w: s.colW[slot] as number,
      h: s.colH[slot] as number,
      ox: s.colOx[slot] as number,
      oy: s.colOy[slot] as number,
    };
    s.contact[slot] = moveBody(grid, body, context);
    s.x[slot] = body.x;
    s.y[slot] = body.y;
    s.vx[slot] = body.vx;
    s.vy[slot] = body.vy;
  }
}

/** Knocks a body back: `dir` away from what hit it, and up when it can fall. */
function knock(world: World, id: number, dir: number, rules: HurtRules, up: boolean): void {
  const s = world.entities;
  const slot = s.slotOf(id);
  s.vx[slot] = dir * rules.knockback.x;
  if (up) s.vy[slot] = -rules.knockback.y;
}

/**
 * Hits in the `interaction` system (ADR-0022), after the gimmicks and before HP: the sword on
 * enemies (once per swing each), then enemies on the body (the lowest id touching it).
 */
export function combatStep(
  world: World,
  runtime: PackRuntime,
): Pick<TickFacts, 'hit' | 'defeated'> {
  const facts = { hit: false, defeated: false };
  const rules = runtime.rules.combat;
  if (rules === undefined || world.enemies.length === 0 || world.party.members.length === 0) {
    return facts;
  }
  const t = world.tick;
  const c = world.controller;
  const body = bodyRect(world);

  // ---- The sword on enemies ----
  const sword = attackHitbox(world, runtime);
  if (sword !== undefined) {
    for (const e of [...world.enemies]) {
      if (t < e.invulnUntilTick || e.lastSwing === c.attackUntilTick) continue;
      const r = enemyRect(world, e.id);
      if (!overlaps(sword, r)) continue;
      e.hp -= rules.swordDamage;
      e.lastSwing = c.attackUntilTick;
      e.hitTick = t;
      e.invulnUntilTick = t + rules.enemy.invulnTicks;
      e.stunUntilTick = t + rules.enemy.stunTicks;
      const away = centerX(r) - centerX(body);
      const dir = away === 0 ? c.facing : away < 0 ? -1 : 1;
      knock(world, e.id, dir, rules.enemy, defOf(runtime, e).fall !== undefined);
      if (e.hp > 0) facts.hit = true;
      else facts.defeated = true;
      if (e.hp <= 0) {
        const s = world.entities;
        const slot = s.slotOf(e.id);
        if (defOf(runtime, e).defeatEffect !== undefined) {
          world.effects.push({
            seq: world.nextEffectSeq++,
            enemyId: e.enemyId,
            x: s.x[slot] as number,
            y: s.y[slot] as number,
            frame: 0,
            // -1: `timers` runs later in this same tick, and the frame is shown from this
            // tick on, so each frame is shown for exactly its `ticks`.
            ticks: -1,
          });
        }
        // What it drops (ADR-0024), at its feet.
        dropFrom(world, runtime, defOf(runtime, e), s.x[slot] as number, s.y[slot] as number);
        world.entities.destroy(e.id);
        world.enemies = world.enemies.filter((x) => x.id !== e.id);
      }
    }
  }

  // ---- Enemies on the body ----
  if (t < c.invulnUntilTick) return facts;
  const toucher = world.enemies.find((e) => overlaps(body, enemyRect(world, e.id)));
  if (toucher === undefined) return facts;
  hurtBody(
    world,
    rules,
    defOf(runtime, toucher).damage,
    centerX(enemyRect(world, toucher.id)),
    -toucher.facing,
  );
  return facts;
}

/**
 * The active character is hit (ADR-0022), by an enemy or a projectile (ADR-0026): HP down,
 * knocked away from `fromX` (Fx; `sameX` when straight above or below), stunned, then unhurt for
 * a while.
 */
export function hurtBody(
  world: World,
  rules: CombatRules,
  damage: number,
  fromX: number,
  sameX: number,
): void {
  const t = world.tick;
  const c = world.controller;
  const party = world.party;
  if (party.hp.length > 0) {
    const i = party.activeIndex;
    party.hp[i] = Math.max(0, (party.hp[i] as number) - damage);
  }
  c.invulnUntilTick = t + rules.player.invulnTicks;
  c.hurtUntilTick = t + rules.player.stunTicks;
  c.climbing = false;
  const away = centerX(bodyRect(world)) - fromX;
  const dir = away === 0 ? sameX : away < 0 ? -1 : 1;
  knock(world, world.party.entityId, dir, rules.player, true);
}

/**
 * Effects of beaten enemies in the `timers` system (ADR-0022 revision): each advances by one tick
 * and is removed once its last frame is over.
 */
export function effectStep(world: World, runtime: PackRuntime): void {
  if (world.effects.length === 0) return;
  world.effects = world.effects.filter((f) => {
    const frames = runtime.enemies?.[f.enemyId]?.defeatEffect?.frames ?? [];
    f.ticks++;
    if (f.ticks >= (frames[f.frame]?.ticks ?? 0)) {
      f.ticks = 0;
      f.frame++;
    }
    return f.frame < frames.length;
  });
}

/** Enemy animations in the `timers` system: the current one advances by one tick. */
export function enemyAnimationStep(world: World, runtime: PackRuntime): void {
  for (const e of world.enemies) {
    const def = defOf(runtime, e);
    const anim = def.sprite.animations[e.anim.name] ?? def.sprite.animations.idle;
    if (anim === undefined || anim.frames.length === 0) continue;
    e.anim.ticks++;
    const frame = anim.frames[e.anim.frame] ?? anim.frames[0];
    if (frame !== undefined && e.anim.ticks >= frame.ticks) {
      e.anim.ticks = 0;
      const next = e.anim.frame + 1;
      e.anim.frame = next < anim.frames.length ? next : anim.loop ? 0 : anim.frames.length - 1;
    }
  }
}
