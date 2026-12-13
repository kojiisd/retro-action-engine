import type { Fx } from '../fx/fx';
import { seedRng } from '../fx/rng';
import { EntityStore } from './entity-store';

/** "Never happened" for tick fields. Far enough back that any age comparison is false. */
export const NEVER = -0x7fffffff;

export interface PartyState {
  /** Character ids, in switch order. */
  members: string[];
  activeIndex: number;
  /** Ticks until the next switch is allowed. */
  cooldownTicks: number;
  /** The entity the active character drives. */
  entityId: number;
  /**
   * Where `placement: 'spawn'` puts the character, and where the party comes back when everyone
   * is down: the spawn the room was entered at.
   */
  spawnX: Fx;
  spawnY: Fx;
  /** HP per member, in `members` order. Empty when the pack has no HP rules (ADR-0016). */
  hp: number[];
  /** The kind of HP-draining tile the body is in ('' for none). */
  hazardId: string;
  /** Ticks in a row in that kind of tile since the last damage. */
  hazardTicks: number;
  /** The spawn (in `World.roomId`) the room was entered at: `spawnX`, `spawnY` (ADR-0018). */
  spawnId: string;
}

/** Per-tick memory of the character controller (docs/input-and-feel.md 6, 8.4). */
export interface ControllerState {
  feelProfileId: string;
  /** -1 or 1. */
  facing: number;
  /** Last tick that ended on the ground. */
  lastGroundedTick: number;
  /** A jump has been made since the last time on the ground (disables coyote time). */
  jumpedSinceGrounded: boolean;
  /** Last tick with a jump press not yet used (jump buffer). */
  jumpPressedTick: number;
  /** Ticks since take-off; NEVER-based while not in a jump. */
  jumpStartTick: number;
  /** The variable-jump cut has been applied to the current jump. */
  jumpCut: boolean;
  /** oneway tiles are ignored while tick < this. */
  dropThroughUntilTick: number;
  /** No control while tick < this. */
  landingLagUntilTick: number;
  /** Ticks of the last left and right presses (SOCD lastWins). */
  leftPressedTick: number;
  rightPressedTick: number;
  /** Attacking while tick < this (ADR-0017); NEVER when not attacking. */
  attackUntilTick: number;
  /** Holding on to a ladder (ADR-0019). */
  climbing: boolean;
  /** Tick of the last `attack` press not used yet (attack buffer, M3-2c); NEVER when none. */
  attackPressedTick: number;
  /** Knocked back by an enemy (ADR-0022): no control while tick < this. */
  hurtUntilTick: number;
  /** Cannot be hurt while tick < this (ADR-0022). Kept across a switch. */
  invulnUntilTick: number;
}

/** An enemy's own state (ADR-0022). Its position and velocity are in the EntityStore. */
export interface EnemyState {
  /** Entity id. */
  readonly id: number;
  /** `enemies.json` id. */
  readonly enemyId: string;
  /** Behavior state, and the tick it was entered. */
  state: string;
  stateSince: number;
  hp: number;
  /** -1 or 1. */
  facing: number;
  /** Cannot be hurt while tick < this; shown flashing. */
  invulnUntilTick: number;
  /** Knocked back: no behavior while tick < this. */
  stunUntilTick: number;
  /** The swing (its `attackUntilTick`) that last hit it: one hit per swing. */
  lastSwing: number;
  /** The tick it was last hit (the `hit` condition is true on the next tick). */
  hitTick: number;
  anim: AnimationState;
}

/**
 * The effect of a beaten enemy (ADR-0022 revision): its `defeatEffect`, once through, at a fixed
 * place. It touches nothing.
 */
export interface EffectState {
  /** Running number, from `World.nextEffectSeq`. */
  readonly seq: number;
  /** `enemies.json` id of the enemy beaten (its `defeatEffect`). */
  readonly enemyId: string;
  /** Bottom center, Fx. */
  readonly x: number;
  readonly y: number;
  /** Frame index, and ticks spent on it so far. */
  frame: number;
  ticks: number;
}

/** Something a beaten enemy dropped (ADR-0024): it falls, waits to be picked up, then goes. */
export interface DropState {
  /** Running number, from `World.nextDropSeq`. */
  readonly seq: number;
  readonly itemId: string;
  /** Bottom center, Fx. */
  x: number;
  y: number;
  /** Fall speed, Fx per tick. */
  vy: number;
  /** The tick it goes away on. */
  readonly untilTick: number;
}

/** A projectile in flight (ADR-0026): straight on until it hits something or its time is up. */
export interface ProjectileState {
  /** Running number, from `World.nextProjectileSeq`. */
  readonly seq: number;
  readonly projectileId: string;
  /** Center, Fx. */
  x: number;
  y: number;
  /** Fx per tick. */
  readonly vx: number;
  readonly vy: number;
  /** The tick it was shot on, and the tick it goes away on. */
  readonly bornTick: number;
  readonly untilTick: number;
}

/** Animation of the party entity's sprite. Advanced by the `timers` system, one tick at a time. */
export interface AnimationState {
  /** Animation name in the active character's sprite ('' before the first tick). */
  name: string;
  /** Frame index in that animation. */
  frame: number;
  /** Ticks spent on the current frame so far. */
  ticks: number;
}

/** The camera (ADR-0009): the view's top-left in room px, and the screen-flip state. */
export interface CameraState {
  x: number;
  y: number;
  /** screenFlip: the screen the view is on. */
  screenX: number;
  screenY: number;
  /** screenFlip `scroll`: the move to the next screen; `ticks` is 0 when none. */
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  tick: number;
  ticks: number;
}

export function newCamera(): CameraState {
  return {
    x: 0,
    y: 0,
    screenX: 0,
    screenY: 0,
    fromX: 0,
    fromY: 0,
    toX: 0,
    toY: 0,
    tick: 0,
    ticks: 0,
  };
}

/**
 * The active character going down (ADR-0025): stopped and flashing (`blink`), then lying while
 * its soul rises (`fallen`). The simulation stands still meanwhile.
 */
export interface DownState {
  phase: 'none' | 'blink' | 'fallen';
  /** The tick the phase began on. */
  since: number;
}

/** A room change in progress (ADR-0018). `phase: 'none'` when there is none. */
export interface TransitionState {
  phase: 'none' | 'out' | 'in';
  /** Ticks spent in the phase so far. */
  tick: number;
  outTicks: number;
  inTicks: number;
  toRoomId: string;
  spawnId: string;
  kind: '' | 'edge' | 'door' | 'warp';
  effect: '' | 'cut' | 'fade';
}

export function noTransition(): TransitionState {
  return {
    phase: 'none',
    tick: 0,
    outTicks: 0,
    inTicks: 0,
    toRoomId: '',
    spawnId: '',
    kind: '',
    effect: '',
  };
}

/**
 * Mutable simulation state (docs/architecture.md). Fields are added together with the systems
 * that use them, and `hashWorld` covers each in the order ADR-0002 fixes. Camera and inventory
 * come later (M2, M3).
 */
export interface World {
  tick: number;
  /** xorshift32 state, a non-zero uint32. Only `fx/rng` touches it. */
  rng: number;
  roomId: string;
  camera: CameraState;
  party: PartyState;
  controller: ControllerState;
  animation: AnimationState;
  /** Room change in progress (ADR-0018). */
  transition: TransitionState;
  /** The active character going down (ADR-0025). */
  down: DownState;
  /** The save point last touched (ADR-0027): where everyone comes back when all are down. */
  respawn: { roomId: string; spawnId: string } | null;
  /** The game is over (ADR-0028): `step` only counts ticks until the app makes a new World. */
  gameOver: boolean;
  /** Indices of the room's exits the body was on when it arrived: closed until it leaves them. */
  disarmedExits: number[];
  flags: Record<string, number | boolean>;
  /** Items the party holds, by id (ADR-0021). An item at 0 is removed. */
  inventory: Record<string, number>;
  /** Indices of the room's event zones the body is in (ADR-0021), ascending. */
  zonesInside: number[];
  /**
   * The map (ADR-0020, M3-6b): per room id, the screens the body has been in, as
   * `row * columns + column`, ascending.
   */
  visited: Record<string, number[]>;
  /** The room's enemies, in ascending id order (ADR-0022). */
  enemies: EnemyState[];
  /** Effects of beaten enemies, in the order they were put (ADR-0022 revision). */
  effects: EffectState[];
  /** Running number of the next effect. */
  nextEffectSeq: number;
  /** What beaten enemies dropped, in the order they were dropped (ADR-0024). */
  drops: DropState[];
  /** Running number of the next drop. */
  nextDropSeq: number;
  /** Projectiles in flight, in the order they were shot (ADR-0026). */
  projectiles: ProjectileState[];
  /** Running number of the next projectile. */
  nextProjectileSeq: number;
  entities: EntityStore;
}

export interface WorldInit {
  readonly seed: number;
  readonly roomId: string;
}

export function newControllerState(feelProfileId: string): ControllerState {
  return {
    feelProfileId,
    facing: 1,
    lastGroundedTick: NEVER,
    jumpedSinceGrounded: false,
    jumpPressedTick: NEVER,
    jumpStartTick: NEVER,
    jumpCut: false,
    dropThroughUntilTick: NEVER,
    landingLagUntilTick: NEVER,
    leftPressedTick: NEVER,
    rightPressedTick: NEVER,
    attackUntilTick: NEVER,
    climbing: false,
    attackPressedTick: NEVER,
    hurtUntilTick: NEVER,
    invulnUntilTick: NEVER,
  };
}

/** A World with no party member and no entity. `sim.createWorld` builds a playable one. */
export function newWorld(init: WorldInit): World {
  return {
    tick: 0,
    rng: seedRng(init.seed),
    roomId: init.roomId,
    camera: newCamera(),
    party: {
      members: [],
      activeIndex: 0,
      cooldownTicks: 0,
      entityId: 0,
      spawnX: 0,
      spawnY: 0,
      hp: [],
      hazardId: '',
      hazardTicks: 0,
      spawnId: '',
    },
    controller: newControllerState(''),
    animation: { name: '', frame: 0, ticks: 0 },
    transition: noTransition(),
    down: { phase: 'none', since: NEVER },
    respawn: null,
    gameOver: false,
    disarmedExits: [],
    flags: {},
    inventory: {},
    zonesInside: [],
    visited: {},
    enemies: [],
    effects: [],
    nextEffectSeq: 0,
    drops: [],
    nextDropSeq: 0,
    projectiles: [],
    nextProjectileSeq: 0,
    entities: new EntityStore(),
  };
}

/** Deep copy. */
export function cloneWorld(world: World): World {
  return {
    tick: world.tick,
    rng: world.rng,
    roomId: world.roomId,
    camera: { ...world.camera },
    party: { ...world.party, members: [...world.party.members], hp: [...world.party.hp] },
    controller: { ...world.controller },
    animation: { ...world.animation },
    transition: { ...world.transition },
    down: { ...world.down },
    respawn: world.respawn === null ? null : { ...world.respawn },
    gameOver: world.gameOver,
    disarmedExits: [...world.disarmedExits],
    flags: { ...world.flags },
    inventory: { ...world.inventory },
    zonesInside: [...world.zonesInside],
    visited: Object.fromEntries(
      Object.entries(world.visited).map(([id, cells]) => [id, [...cells]]),
    ),
    enemies: world.enemies.map((e) => ({ ...e, anim: { ...e.anim } })),
    effects: world.effects.map((e) => ({ ...e })),
    nextEffectSeq: world.nextEffectSeq,
    drops: world.drops.map((d) => ({ ...d })),
    nextDropSeq: world.nextDropSeq,
    projectiles: world.projectiles.map((p) => ({ ...p })),
    nextProjectileSeq: world.nextProjectileSeq,
    entities: world.entities.clone(),
  };
}
