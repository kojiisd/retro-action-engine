import { tileClassAt } from '../collision/grid';
import { moveBody } from '../collision/move';
import type { HazardDef, PackRuntime } from '../runtime/pack';
import type { TileClass } from '../runtime/tile';
import { NEVER, newControllerState, type World } from '../world/world';
import { cancelAttack } from './attack';
import { bodyContext } from './blocking';
import { placeEnemies } from './enemies';
import { enterRoom } from './exits';
import { activeTags } from './items';
import { activeCharacter, applyCharacter, isAlive, nextAlive } from './party';
import type { TickFacts } from './sounds';

// `roomGrid` lives in sim.ts, which imports this module; take it as an argument instead.
type GridOf = (runtime: PackRuntime, roomId: string) => Parameters<typeof tileClassAt>[0];

/**
 * The tile under the center of the party entity's box (ADR-0016): media and HP-draining tiles
 * are judged at this one point. Undefined outside the room.
 */
export function tileAtBodyCenter(
  world: World,
  runtime: PackRuntime,
  gridOf: GridOf,
): TileClass | undefined {
  const s = world.entities;
  const slot = s.slotOf(world.party.entityId);
  const cx = (s.x[slot] as number) + (s.colOx[slot] as number) + ((s.colW[slot] as number) >> 1);
  const cy = (s.y[slot] as number) + (s.colOy[slot] as number) + ((s.colH[slot] as number) >> 1);
  const size = runtime.tileSize;
  // Fx to px with a floor (>>), then the cell (an exact integer floor division, as in movement).
  return tileClassAt(
    gridOf(runtime, world.roomId),
    Math.floor((cx >> 8) / size),
    Math.floor((cy >> 8) / size),
  );
}

/** HP of every member at the start of a game: the characters' maxima, or none without HP rules. */
export function initialHp(runtime: PackRuntime, members: readonly string[]): number[] {
  if (runtime.rules.hp === undefined) return [];
  return members.map((id) => {
    const max = runtime.characters[id]?.hp?.max;
    if (max === undefined || !Number.isInteger(max) || max < 1) {
      throw new RangeError(`party member "${id}" needs hp.max (a positive integer) with rules.hp`);
    }
    return max;
  });
}

/** A hazard's values for the active character: the first `byTag` entry that matches wins. */
function hazardFor(
  def: HazardDef,
  tags: ReadonlySet<string>,
): { damage: number; interval: number } {
  for (const entry of def.byTag ?? []) {
    if (entry.anyTag.some((tag) => tags.has(tag))) {
      return {
        damage: entry.damage ?? def.damage,
        interval: entry.intervalTicks ?? def.intervalTicks,
      };
    }
  }
  return { damage: def.damage, interval: def.intervalTicks };
}

/** Puts the active body at rest and works out what it stands on, as at the start of a game. */
export function settleBody(world: World, runtime: PackRuntime, gridOf: GridOf): void {
  const s = world.entities;
  const slot = s.slotOf(world.party.entityId);
  s.vx[slot] = 0;
  s.vy[slot] = 0;
  s.contact[slot] = moveBody(
    gridOf(runtime, world.roomId),
    {
      x: s.x[slot] as number,
      y: s.y[slot] as number,
      vx: 0,
      vy: 0,
      w: s.colW[slot] as number,
      h: s.colH[slot] as number,
      ox: s.colOx[slot] as number,
      oy: s.colOy[slot] as number,
    },
    bodyContext(world, runtime),
  );
}

/**
 * HP in the `interaction` system (ADR-0016): HP-draining tiles under the body's center, then
 * what happens when the active character's HP reaches 0 (switch to a living member, or everyone
 * back at the room's entry with full HP). Returns true when the body was moved without
 * travelling (do not interpolate its sprite).
 */
export function hpStep(
  world: World,
  runtime: PackRuntime,
  gridOf: GridOf,
  facts?: Pick<TickFacts, 'down'>,
): boolean {
  const rules = runtime.rules.hp;
  if (rules === undefined) return false;
  const party = world.party;

  // ---- HP-draining tiles ----
  const id = tileAtBodyCenter(world, runtime, gridOf)?.hazard ?? '';
  const def = id === '' ? undefined : runtime.rules.hazards?.[id];
  const touching = def === undefined ? '' : id;
  if (touching !== party.hazardId) {
    party.hazardId = touching;
    party.hazardTicks = 0;
  }
  if (def !== undefined) {
    const { damage, interval } = hazardFor(def, activeTags(world, runtime));
    party.hazardTicks++;
    if (party.hazardTicks >= interval) {
      party.hazardTicks = 0;
      const index = party.activeIndex;
      party.hp[index] = Math.max(0, (party.hp[index] as number) - damage);
    }
  }
  if (isAlive(world, party.activeIndex)) return false;

  // ---- Down ----
  if (facts !== undefined) facts.down = true;
  party.hazardId = '';
  party.hazardTicks = 0;
  // With the going-down effect (ADR-0025) the switch, the restart or the end of the game waits
  // until it is over.
  if (rules.down !== undefined) {
    // From the next tick on: this one already ran the other systems.
    world.down = { phase: 'blink', since: world.tick + 1 };
    const s = world.entities;
    const slot = s.slotOf(party.entityId);
    s.vx[slot] = 0;
    s.vy[slot] = 0;
    return false;
  }
  if (endsGame(world, runtime)) {
    endGame(world);
    return false;
  }
  return afterDown(world, runtime, gridOf);
}

/**
 * Whether the active character going down ends the game (ADR-0028): `onDeath: 'gameOver'`, or
 * no living member to switch to and `onAllDown: 'gameOver'`.
 */
function endsGame(world: World, runtime: PackRuntime): boolean {
  const rules = runtime.rules.hp;
  if (rules === undefined) return false;
  if (rules.onDeath === 'gameOver') return true;
  return (
    rules.onDeath === 'switchToAlive' &&
    nextAlive(world) === undefined &&
    rules.onAllDown === 'gameOver'
  );
}

/** The game is over (ADR-0028): the body stays where it is, still. */
function endGame(world: World): void {
  world.gameOver = true;
  const s = world.entities;
  const slot = s.slotOf(world.party.entityId);
  s.vx[slot] = 0;
  s.vy[slot] = 0;
}

/**
 * The going-down effect while it is on (ADR-0025), instead of the other systems: `blink` for
 * `blinkTicks` ticks, then `fallen` for `fallTicks`, then, on the next tick, the switch or the
 * restart. Returns true when the body was moved without travelling.
 */
export function downStep(world: World, runtime: PackRuntime, gridOf: GridOf): boolean {
  const rules = runtime.rules.hp?.down;
  const down = world.down;
  // Ticks spent in the phase before this one.
  const spent = world.tick - down.since;
  if (down.phase === 'blink') {
    if (spent >= (rules?.blinkTicks ?? 0)) world.down = { phase: 'fallen', since: world.tick };
    return false;
  }
  if (spent < (rules?.fallTicks ?? 0)) return false;
  // The game is over (ADR-0028): the character stays lying (the soul is no longer drawn).
  if (endsGame(world, runtime)) {
    endGame(world);
    return false;
  }
  world.down = { phase: 'none', since: NEVER };
  return afterDown(world, runtime, gridOf);
}

/**
 * After the active character went down (ADR-0016), when the game goes on: switch to a living
 * member, or everyone back at the save point (or where the party entered the room) with full HP.
 */
function afterDown(world: World, runtime: PackRuntime, gridOf: GridOf): boolean {
  const rules = runtime.rules.hp;
  const party = world.party;
  const next = rules?.onDeath === 'switchToAlive' ? nextAlive(world) : undefined;
  const s = world.entities;
  const slot = s.slotOf(party.entityId);
  if (next !== undefined) {
    const switchRules = runtime.rules.party.switch;
    party.activeIndex = next;
    party.cooldownTicks = switchRules.cooldownTicks;
    cancelAttack(world.controller);
    world.controller.climbing = false;
    applyCharacter(world, activeCharacter(world, runtime));
    if (switchRules.placement === 'spawn') {
      s.x[slot] = party.spawnX;
      s.y[slot] = party.spawnY;
      settleBody(world, runtime, gridOf);
      return true;
    }
    return false;
  }
  // Everyone is down: back at the save point last touched (ADR-0027), or else where the party
  // entered the room, all at full HP.
  party.hp = initialHp(runtime, party.members);
  const back = world.respawn;
  if (back !== null && runtime.rooms[back.roomId]?.spawns[back.spawnId] !== undefined) {
    party.cooldownTicks = 0;
    world.controller = newControllerState(world.controller.feelProfileId);
    world.animation = { name: '', frame: 0, ticks: 0 };
    enterRoom(world, runtime, gridOf, back.roomId, back.spawnId, false);
    return true;
  }
  party.cooldownTicks = 0;
  s.x[slot] = party.spawnX;
  s.y[slot] = party.spawnY;
  world.controller = newControllerState(world.controller.feelProfileId);
  world.animation = { name: '', frame: 0, ticks: 0 };
  // The room's enemies come back too, as on any entry (ADR-0022).
  placeEnemies(world, runtime, world.roomId);
  settleBody(world, runtime, gridOf);
  return true;
}
