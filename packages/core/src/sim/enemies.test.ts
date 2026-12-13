// Enemies and hits (ADR-0022). Expectations come from the fixture's enemy, combat rules and
// animation, never fixed numbers in the engine. Names and values are fictional test data.
import { describe, expect, it } from 'vitest';
import { fromPx } from '../fx/fx';
import { hashWorld } from '../hash/hash';
import type { InputFrame } from '../input/frame';
import { Recorder, runReplayHeadless } from '../replay/replay';
import { script } from '../replay/script';
import type {
  AnimationDef,
  CharacterDef,
  CombatRules,
  EnemyDef,
  EnemyPlacement,
  ExitDef,
  PackRuntime,
  ProjectileDef,
  RoomData,
} from '../runtime/pack';
import {
  boxRoom,
  buildRoom,
  pxToFx,
  setTile,
  simRuntime,
  TEST_TILE_CLASSES,
  WALKER,
} from '../test-support';
import { cloneWorld, NEVER, type World } from '../world/world';
import { createWorld, type StepOutput, step } from './sim';

const T = 16;
const W = 30;
const H = 8;
const FLOOR_ROW = H - 2;
const feetY = fromPx((FLOOR_ROW + 1) * T);
const colX = (col: number) => fromPx(col * T + T / 2);

const SWING: AnimationDef = {
  frames: [
    { frame: 'wind', ticks: 2 },
    {
      frame: 'slash',
      ticks: 4,
      hitbox: { x: fromPx(4), y: fromPx(-14), w: fromPx(14), h: fromPx(12) },
    },
    { frame: 'rest', ticks: 2 },
  ],
  loop: false,
};
const FENCER: CharacterDef = {
  ...WALKER,
  id: 'fencer',
  hp: { max: 20 },
  sprite: {
    atlas: 'c',
    animations: {
      idle: { frames: [{ frame: 'idle', ticks: 1 }], loop: true },
      attack: SWING,
    },
  },
};

const BEETLE: EnemyDef = {
  id: 'beetle',
  hp: 2,
  damage: 3,
  collider: { w: fromPx(12), h: fromPx(10), ox: fromPx(-6), oy: fromPx(-10) },
  sprite: {
    atlas: 'e',
    animations: {
      idle: {
        frames: [
          { frame: 'walk-0', ticks: 3 },
          { frame: 'walk-1', ticks: 3 },
        ],
        loop: true,
      },
    },
  },
  fall: { gravity: pxToFx(0.25), maxFallSpeed: fromPx(4) },
  behavior: {
    initial: 'walk',
    states: {
      walk: {
        actions: [
          { type: 'patrol', speed: pxToFx(0.5) },
          { type: 'turnAtEdge' },
          { type: 'turnAtWall' },
        ],
        transitions: [{ when: { type: 'playerWithin', px: 40 }, to: 'rush' }],
      },
      rush: {
        actions: [{ type: 'chase', speed: fromPx(1), range: 64 }, { type: 'turnAtWall' }],
        transitions: [{ when: { type: 'playerBeyond', px: 64 }, to: 'walk' }],
      },
    },
  },
};

const COMBAT: CombatRules = {
  swordDamage: 1,
  player: { invulnTicks: 40, stunTicks: 10, knockback: { x: pxToFx(1.5), y: fromPx(2) } },
  enemy: { invulnTicks: 8, stunTicks: 8, knockback: { x: pxToFx(1.5), y: fromPx(1) } },
};

function roomOf(
  id: string,
  rows: readonly string[],
  enemies: EnemyPlacement[],
  exits: ExitDef[] = [],
): RoomData {
  const grid = buildRoom(rows, T);
  return {
    id,
    widthTiles: grid.widthTiles,
    heightTiles: grid.heightTiles,
    collision: grid.collision,
    tileClasses: TEST_TILE_CLASSES,
    spawns: { start: { x: colX(3), y: feetY } },
    enemies,
    exits,
  };
}

function runtimeOf(
  enemies: EnemyPlacement[],
  options: { rows?: string[]; enemy?: Partial<EnemyDef>; exits?: ExitDef[] } = {},
): PackRuntime {
  const rows = options.rows ?? boxRoom(W, H);
  const base = simRuntime({ rows, spawn: [3, FLOOR_ROW], members: ['fencer'] });
  return {
    ...base,
    rooms: {
      room: roomOf('room', rows, enemies, options.exits),
      other: roomOf('other', boxRoom(W, H), []),
    },
    characters: { ...base.characters, fencer: FENCER },
    enemies: { beetle: { ...BEETLE, ...options.enemy } },
    rules: {
      ...base.rules,
      hp: { scope: 'perCharacter', onDeath: 'switchToAlive', onAllDown: 'respawnAtSavePoint' },
      combat: COMBAT,
    },
  };
}

const at = (col: number, facing = -1, y = feetY): EnemyPlacement => ({
  enemyId: 'beetle',
  x: colX(col),
  y,
  facing,
});
const start = (runtime: PackRuntime): World =>
  createWorld(runtime, { roomId: 'room', spawnId: 'start', seed: 1, feelProfile: 'retro' });
const run = (world: World, runtime: PackRuntime, frames: readonly InputFrame[]): StepOutput[] =>
  frames.map((frame) => step(world, frame, runtime));
const idle = (n: number) => script().build(n);
const enemyX = (world: World, i = 0) => {
  const e = world.enemies[i];
  return e === undefined ? undefined : (world.entities.x[world.entities.slotOf(e.id)] as number);
};
const bodyX = (world: World) =>
  world.entities.x[world.entities.slotOf(world.party.entityId)] as number;

describe('enemy behavior (ADR-0022)', () => {
  it('patrols, turns at a wall, and keeps its state while the player is far', () => {
    const runtime = runtimeOf([at(W - 4, 1)]);
    const world = start(runtime);
    const x0 = enemyX(world) as number;
    run(world, runtime, idle(20));
    expect(enemyX(world)).toBeGreaterThan(x0);
    // Into the right wall, then back.
    run(world, runtime, idle(200));
    expect(world.enemies[0]?.facing).toBe(-1);
    expect(world.enemies[0]?.state).toBe('walk');
  });

  it('turns at the edge of a shelf instead of falling', () => {
    const rows = boxRoom(W, H);
    for (let c = 10; c <= 16; c++) setTile(rows, c, 3, '=');
    const runtime = runtimeOf([at(13, 1, fromPx(3 * T))], { rows });
    const world = start(runtime);
    const ys: number[] = [];
    for (const _ of idle(400)) {
      run(world, runtime, idle(1));
      ys.push(
        world.entities.y[world.entities.slotOf((world.enemies[0] as { id: number }).id)] as number,
      );
    }
    expect(new Set(ys)).toEqual(new Set([fromPx(3 * T)]));
    expect(world.enemies[0]?.facing).toBeDefined();
  });

  it('rushes at the player within range, and goes back to its walk beyond it', () => {
    const runtime = runtimeOf([at(12)]);
    const world = start(runtime);
    // Walk up to it: within 40 px it changes state and comes at the body.
    let rushed = false;
    for (let i = 0; i < 200 && !rushed; i++) {
      run(world, runtime, script().hold('right', 1).build(1));
      rushed = world.enemies[0]?.state === 'rush';
    }
    expect(rushed).toBe(true);
    // Run away to the left: beyond 64 px it walks again.
    world.controller.invulnUntilTick = world.tick + 10_000;
    run(world, runtime, script().hold('left', 120).build(120));
    expect(world.enemies[0]?.state).toBe('walk');
  });

  it('does not move while off screen (isActive), and moves once in view', () => {
    const base = runtimeOf([at(W - 3)], {});
    const runtime: PackRuntime = {
      ...base,
      display: {
        width: 10 * T,
        height: 8 * T,
        hudReserve: { top: 0, bottom: 0 },
        orientation: 'any',
      },
      camera: {
        mode: 'scroll',
        activationMarginPx: 0,
        scroll: {
          deadzone: { w: 16, h: 16 },
          lookahead: { x: 0, y: 0 },
          lerpShift: 0,
          lockY: true,
          followY: 'always',
        },
      },
    };
    const world = start(runtime);
    const x0 = enemyX(world);
    run(world, runtime, idle(60));
    expect(enemyX(world)).toBe(x0);
    // Its behavior does not run either: no speed set.
    const e = world.enemies[0] as { id: number };
    expect(world.entities.vx[world.entities.slotOf(e.id)]).toBe(0);
  });
});

describe('hits (ADR-0022)', () => {
  it('touching an enemy costs its damage, knocks the body back, then the body cannot be hurt', () => {
    const stay = {
      initial: 'stay',
      states: { stay: { actions: [{ type: 'idle' as const }], transitions: [] } },
    };
    const runtime = runtimeOf([at(6)], { enemy: { behavior: stay } });
    const world = start(runtime);
    const max = FENCER.hp?.max as number;
    for (let i = 0; i < 120 && world.party.hp[0] === max; i++) {
      run(world, runtime, script().hold('right', 1).build(1));
    }
    expect(world.party.hp[0]).toBe(max - BEETLE.damage);
    const hitAt = world.tick - 1;
    expect(world.controller.invulnUntilTick).toBe(hitAt + COMBAT.player.invulnTicks);
    expect(world.controller.hurtUntilTick).toBe(hitAt + COMBAT.player.stunTicks);
    // Knocked away (to the left of the enemy) whatever is held; no jump and no swing meanwhile.
    const x = bodyX(world);
    run(world, runtime, script().hold('right', 2).build(2));
    run(
      world,
      runtime,
      script()
        .tap('jump')
        .tap('attack', { at: 1 })
        .build(COMBAT.player.stunTicks - 4),
    );
    expect(bodyX(world)).toBeLessThan(x);
    expect(world.controller.jumpStartTick).toBe(NEVER);
    expect(world.controller.attackUntilTick).toBe(NEVER);
    // Blinking while it cannot be hurt.
    const vis = run(world, runtime, idle(8)).map(
      (o) => o.render.sprites.find((s) => s.id === world.party.entityId)?.visible,
    );
    expect(vis).toContain(false);
    expect(vis).toContain(true);
    // Kept on the enemy: no more damage until the time runs out, then the next touch hurts.
    const enemyAt = enemyX(world) as number;
    const slot = world.entities.slotOf(world.party.entityId);
    while (world.tick < world.controller.invulnUntilTick) {
      world.entities.x[slot] = enemyAt;
      run(world, runtime, idle(1));
      expect(world.party.hp[0]).toBe(max - BEETLE.damage);
    }
    world.entities.x[slot] = enemyAt;
    run(world, runtime, idle(1));
    expect(world.party.hp[0]).toBe(max - 2 * BEETLE.damage);
  });

  it('two sword hits beat it; one swing hits once; a hit knocks it back and makes it flash', () => {
    const runtime = runtimeOf([at(4)], {
      enemy: {
        behavior: {
          initial: 'stay',
          states: { stay: { actions: [{ type: 'idle' }], transitions: [] } },
        },
      },
    });
    const world = start(runtime);
    world.controller.invulnUntilTick = world.tick + 10_000;
    const x0 = enemyX(world) as number;
    const outs = run(world, runtime, script().tap('attack').build(10));
    expect(world.enemies[0]?.hp).toBe(BEETLE.hp - COMBAT.swordDamage);
    expect(enemyX(world)).toBeGreaterThan(x0);
    expect(outs.some((o) => o.render.sprites.some((s) => s.flash === true))).toBe(true);
    // Back within reach, and a second swing.
    run(world, runtime, idle(30));
    const wait = world.enemies[0];
    world.entities.x[world.entities.slotOf((wait as { id: number }).id)] = x0;
    run(world, runtime, script().tap('attack').build(10));
    expect(world.enemies).toEqual([]);
    const [out] = run(world, runtime, idle(1));
    expect(out?.render.sprites.map((s) => s.id)).toEqual([world.party.entityId]);
  });

  it('comes back when the room is entered again (here: back at the entrance after going down)', () => {
    const stay = {
      initial: 'stay',
      states: { stay: { actions: [{ type: 'idle' as const }], transitions: [] } },
    };
    const runtime = runtimeOf([at(4)], { enemy: { behavior: stay } });
    const world = start(runtime);
    world.controller.invulnUntilTick = world.tick + 10_000;
    const x0 = enemyX(world) as number;
    for (let n = 0; n < BEETLE.hp && world.enemies.length > 0; n++) {
      world.entities.x[world.entities.slotOf((world.enemies[0] as { id: number }).id)] = x0;
      run(world, runtime, script().tap('attack').build(20));
    }
    expect(world.enemies).toEqual([]);
    // Down: everyone is back at the room's entrance with full HP, and so is the enemy.
    world.party.hp = [0];
    run(world, runtime, idle(2));
    expect(world.enemies).toHaveLength(1);
    expect(world.enemies[0]?.hp).toBe(BEETLE.hp);
    expect(world.controller.invulnUntilTick).toBeLessThan(world.tick);
  });
});

describe('defeat effect (ADR-0022 revision)', () => {
  const stay = {
    initial: 'stay',
    states: { stay: { actions: [{ type: 'idle' as const }], transitions: [] } },
  };
  const POOF = {
    atlas: 'fx',
    frames: [
      { frame: 'poof-0', ticks: 2 },
      { frame: 'poof-1', ticks: 3 },
      { frame: 'poof-2', ticks: 1 },
    ],
  };
  /** Beats the fixture's enemy with swings; returns the outputs from the beating swing on. */
  const beat = (world: World, runtime: PackRuntime): StepOutput[] => {
    world.controller.invulnUntilTick = world.tick + 10_000;
    const slot = () => world.entities.slotOf((world.enemies[0] as { id: number }).id);
    const x0 = world.entities.x[slot()] as number;
    const outs: StepOutput[] = [];
    while (world.enemies.length > 0) {
      world.entities.x[slot()] = x0;
      for (const frame of script().tap('attack').build(20)) {
        const out = step(world, frame, runtime);
        if (world.enemies.length === 0 || outs.length > 0) outs.push(out);
      }
    }
    return outs;
  };
  const effectFrames = (outs: readonly StepOutput[]) =>
    outs.map((o) => o.render.sprites.find((s) => s.atlas === 'fx')?.frame ?? '-');

  it('puts the effect at its feet: each frame for its ticks, then it is gone', () => {
    const runtime = runtimeOf([at(4)], { enemy: { behavior: stay, defeatEffect: POOF } });
    const world = start(runtime);
    const x = enemyX(world) as number;
    const outs = beat(world, runtime);
    const expected = POOF.frames.flatMap((f) => Array.from({ length: f.ticks }, () => f.frame));
    expect(effectFrames(outs).slice(0, expected.length + 2)).toEqual([...expected, '-', '-']);
    const first = outs[0]?.render.sprites.find((s) => s.atlas === 'fx');
    expect(first).toMatchObject({
      x: Math.floor(x / 256),
      y: Math.floor(feetY / 256),
      teleported: true,
    });
    expect(world.effects).toEqual([]);
    expect(world.nextEffectSeq).toBe(1);
  });

  it('puts nothing for an enemy without one, and clears effects when the room is entered', () => {
    const plain = runtimeOf([at(4)], { enemy: { behavior: stay } });
    const world = start(plain);
    expect(effectFrames(beat(world, plain)).every((f) => f === '-')).toBe(true);
    expect(world.nextEffectSeq).toBe(0);

    const runtime = runtimeOf([at(4)], { enemy: { behavior: stay, defeatEffect: POOF } });
    const other = start(runtime);
    beat(other, runtime);
    // Beaten again on a fresh start, then everyone goes down before the effect is over.
    const again = start(runtime);
    again.controller.invulnUntilTick = again.tick + 10_000;
    const slot = () => again.entities.slotOf((again.enemies[0] as { id: number }).id);
    const x0 = again.entities.x[slot()] as number;
    while (again.enemies.length > 0) {
      again.entities.x[slot()] = x0;
      run(
        again,
        runtime,
        script()
          .tap('attack')
          .build(again.enemies[0]?.hp === 1 ? 4 : 20),
      );
    }
    expect(again.effects.length).toBe(1);
    again.party.hp = [0];
    run(again, runtime, idle(1));
    expect(again.effects).toEqual([]);
    expect(again.enemies).toHaveLength(1);
  });
});

describe('determinism (ADR-0022)', () => {
  it('a replay with enemies and hits gives the same hash every tick', () => {
    const runtime = runtimeOf([at(8), at(14, 1)]);
    const frames = [
      ...script().hold('right', 40).build(40),
      ...script().tap('attack').build(12),
      ...script().hold('right', 60).tap('attack', { at: 30 }).build(60),
    ];
    const world = start(runtime);
    const recorder = new Recorder();
    const hashes = frames.map((f) => {
      recorder.push(f);
      step(world, f, runtime);
      return hashWorld(world);
    });
    const file = recorder.toFile(runtime, {
      roomId: 'room',
      spawnId: 'start',
      seed: 1,
      feelProfile: 'retro',
    });
    expect(
      runReplayHeadless(file, runtime, { checkpointEvery: 1 }).checkpoints.map((c) => c.hash),
    ).toEqual(hashes);
    const a = start(runtime);
    const b = start(runtime);
    (b.enemies[0] as { hp: number }).hp = 1;
    expect(hashWorld(a)).not.toEqual(hashWorld(b));
  });
});

// ---- ADR-0024 (M3-4b): the remaining steps, the flag condition, named events and drops ----

const behaviorOf = (
  states: EnemyDef['behavior']['states'],
  initial = Object.keys(states)[0] as string,
): EnemyDef['behavior'] => ({ initial, states });
const enemyY = (world: World, i = 0) => {
  const e = world.enemies[i];
  return e === undefined ? undefined : (world.entities.y[world.entities.slotOf(e.id)] as number);
};
/** Steps one tick at a time, recording the first enemy's feet after each. */
const trackY = (world: World, runtime: PackRuntime, n: number): number[] =>
  idle(n).map((frame) => {
    step(world, frame, runtime);
    return enemyY(world) as number;
  });

describe('more enemy steps (ADR-0024)', () => {
  it('flee: moves away from the player within range, and stands still beyond it', () => {
    const flee = behaviorOf({
      run: { actions: [{ type: 'flee', speed: fromPx(1), range: 64 }], transitions: [] },
    });
    const near = runtimeOf([at(6, -1)], { enemy: { behavior: flee } });
    const world = start(near);
    const x0 = enemyX(world) as number;
    run(world, near, idle(10));
    expect(world.enemies[0]?.facing).toBe(1);
    expect(enemyX(world)).toBe(x0 + 10 * fromPx(1));

    const far = runtimeOf([at(W - 4, -1)], { enemy: { behavior: flee } });
    const still = start(far);
    const x1 = enemyX(still);
    run(still, far, idle(10));
    expect(enemyX(still)).toBe(x1);
  });

  it('jumpEvery: jumps from the ground every `ticks` of its state, not on entering it', () => {
    // Longer than the time in the air (about 2 * velocity / gravity = 24 ticks).
    const ticks = 40;
    const hop = behaviorOf({
      hop: { actions: [{ type: 'jumpEvery', ticks, velocity: fromPx(3) }], transitions: [] },
    });
    const runtime = runtimeOf([at(20)], { enemy: { behavior: hop } });
    const world = start(runtime);
    const ys = trackY(world, runtime, ticks * 3);
    // On the floor until the tick `ticks`, in the air right after.
    expect(ys.slice(0, ticks)).toEqual(Array.from({ length: ticks }, () => feetY));
    expect(ys[ticks]).toBeLessThan(feetY);
    // Up and down again within the next period, and up once more on the next multiple.
    const landed = ys.indexOf(feetY, ticks);
    expect(landed).toBeGreaterThan(ticks);
    expect(landed).toBeLessThan(2 * ticks);
    expect(ys[2 * ticks]).toBeLessThan(feetY);
  });

  it('bounce: leaves the ground on every landing', () => {
    const bouncy = behaviorOf({
      boing: { actions: [{ type: 'bounce', velocity: fromPx(2) }], transitions: [] },
    });
    const runtime = runtimeOf([at(20)], { enemy: { behavior: bouncy } });
    const world = start(runtime);
    const ys = trackY(world, runtime, 120);
    // On the floor again and again, never for more than two ticks running (a landing that
    // ends exactly on the floor is seen as grounded one tick later).
    let run = 0;
    let longest = 0;
    let landings = 0;
    for (const y of ys) {
      run = y === feetY ? run + 1 : 0;
      if (run === 1) landings++;
      longest = Math.max(longest, run);
    }
    expect(landings).toBeGreaterThan(3);
    expect(longest).toBeLessThanOrEqual(2);
  });

  it('sineFloat: follows the table, one period at a time, without drifting', () => {
    const table = [0, 181, 256, 181, 0, -181, -256, -181];
    const periodTicks = 32;
    const amplitude = fromPx(8);
    const float = behaviorOf({
      hover: {
        actions: [{ type: 'sineFloat', amplitude, periodTicks, table }],
        transitions: [],
      },
    });
    const { fall: _fall, ...flier } = { ...BEETLE, behavior: float };
    const midY = fromPx(4 * T);
    const base = runtimeOf([at(20, -1, midY)]);
    const runtime: PackRuntime = { ...base, enemies: { beetle: flier } };
    const world = start(runtime);
    // The offset at phase k, from the table: amplitude * value / 256.
    const offset = (k: number) =>
      (amplitude * (table[Math.floor((k * table.length) / periodTicks)] as number)) / 256;
    const ys = trackY(world, runtime, periodTicks * 3);
    ys.forEach((y, i) => {
      expect(y).toBe(midY + offset((i + 1) % periodTicks) - offset(0));
    });
    expect(ys[periodTicks - 1]).toBe(midY);
    expect(Math.min(...ys)).toBe(midY - amplitude);
    expect(Math.max(...ys)).toBe(midY + amplitude);
  });

  it('chase on both axes: a flier comes down to the player as well as across, and bobs on top', () => {
    const speed = pxToFx(0.5);
    const table = [0, 256, 0, -256];
    const flyAt = (actions: EnemyDef['behavior']['states'][string]['actions']) => {
      const { fall: _fall, ...flier } = {
        ...BEETLE,
        behavior: behaviorOf({ fly: { actions, transitions: [] } }),
      };
      const base = runtimeOf([at(8, -1, fromPx(3 * T))]);
      return { ...base, enemies: { beetle: flier } } as PackRuntime;
    };
    const plain = flyAt([{ type: 'chase', speed, range: 400, axis: 'both' }]);
    const world = start(plain);
    world.controller.invulnUntilTick = 10_000;
    const x0 = enemyX(world) as number;
    const y0 = enemyY(world) as number;
    run(world, plain, idle(8));
    expect(enemyX(world)).toBe(x0 - 8 * speed);
    expect(enemyY(world)).toBe(y0 + 8 * speed);

    // `sineFloat` adds its bob to the chase: after one period only the chase is left.
    const periodTicks = 8;
    const bobbing = flyAt([
      { type: 'chase', speed, range: 400, axis: 'both' },
      { type: 'sineFloat', amplitude: fromPx(4), periodTicks, table },
    ]);
    const both = start(bobbing);
    both.controller.invulnUntilTick = 10_000;
    const ys = trackY(both, bobbing, periodTicks);
    expect(ys[periodTicks - 1]).toBe(y0 + periodTicks * speed);
    expect(new Set(ys.map((y, i) => y - y0 - (i + 1) * speed)).size).toBeGreaterThan(1);
  });

  it('emit: fires the named event once, on entering the state; flag: moves on a flag', () => {
    const emitter = behaviorOf({
      sleep: {
        actions: [{ type: 'idle' }],
        transitions: [{ when: { type: 'flag', key: 'alarm', equals: true }, to: 'awake' }],
      },
      awake: { actions: [{ type: 'emit', event: 'woke' }], transitions: [] },
    });
    const base = runtimeOf([at(20)], { enemy: { behavior: emitter } });
    const runtime: PackRuntime = {
      ...base,
      items: { gem: { id: 'gem', kind: 'key', stack: 9 } },
      events: {
        woke: { conditions: [], actions: [{ setFlag: 'woke' }, { giveItem: 'gem' }] },
        unused: { conditions: [], actions: [{ setFlag: 'never' }] },
      },
    };
    const world = start(runtime);
    run(world, runtime, idle(10));
    expect(world.enemies[0]?.state).toBe('sleep');
    world.flags.alarm = true;
    const outs = run(world, runtime, idle(30));
    expect(world.enemies[0]?.state).toBe('awake');
    expect(world.flags.woke).toBe(true);
    expect(world.flags.never).toBeUndefined();
    expect(world.inventory.gem).toBe(1);
    expect(outs.flatMap((o) => o.notices)).toEqual([{ kind: 'pickup', itemId: 'gem', count: 1 }]);
  });
});

describe('drops (ADR-0024)', () => {
  const stay = behaviorOf({ stay: { actions: [{ type: 'idle' }], transitions: [] } });
  const DROPS = {
    gravity: pxToFx(0.25),
    maxFallSpeed: fromPx(4),
    box: { w: fromPx(10), h: fromPx(8) },
    lifetimeTicks: 90,
    blinkTicks: 30,
  };
  const withDrops = (chance: number, item: 'heart' | 'gem' = 'heart'): PackRuntime => {
    const base = runtimeOf([at(4)], {
      enemy: { behavior: stay, drops: [{ itemId: item, chance }] },
    });
    return {
      ...base,
      items: {
        heart: {
          id: 'heart',
          kind: 'consumable',
          stack: 1,
          heal: 8,
          sprite: { atlas: 'i', frame: 'heart' },
        },
        gem: { id: 'gem', kind: 'key', stack: 1, sprite: { atlas: 'i', frame: 'gem' } },
      },
      rules: { ...base.rules, drops: DROPS },
    };
  };
  /** Beats the first enemy where it stands with swings (the body cannot be hurt meanwhile). */
  const beat = (world: World, runtime: PackRuntime) => {
    world.controller.invulnUntilTick = world.tick + 10_000;
    const slot = () => world.entities.slotOf((world.enemies[0] as { id: number }).id);
    const x0 = world.entities.x[slot()] as number;
    while (world.enemies.length > 0) {
      world.entities.x[slot()] = x0;
      for (const frame of script().tap('attack').build(20)) {
        step(world, frame, runtime);
        if (world.enemies.length === 0) break;
      }
    }
  };

  it('a sure drop lands at its feet; picking it up heals the active character up to its maximum', () => {
    const runtime = withDrops(65536);
    const world = start(runtime);
    const x = enemyX(world) as number;
    world.party.hp = [5];
    // Keep the body away while it is dropped.
    const bodySlot = world.entities.slotOf(world.party.entityId);
    beat(world, runtime);
    expect(world.drops).toHaveLength(1);
    expect(world.drops[0]).toMatchObject({ seq: 0, itemId: 'heart', x, y: feetY });
    expect(world.nextDropSeq).toBe(1);
    // In the hash (ADR-0002).
    const other = cloneWorld(world);
    (other.drops[0] as { vy: number }).vy += 1;
    expect(hashWorld(other)).not.toEqual(hashWorld(world));
    // Walk onto it: +8 HP, no notice, gone.
    world.entities.x[bodySlot] = x;
    const out = step(world, script().build(1)[0] as InputFrame, runtime);
    expect(world.party.hp).toEqual([13]);
    expect(out.notices).toEqual([]);
    expect(world.drops).toEqual([]);
    expect(world.inventory).toEqual({});

    // Capped at the maximum.
    const full = start(runtime);
    full.party.hp = [18];
    beat(full, runtime);
    full.entities.x[full.entities.slotOf(full.party.entityId)] = x;
    run(full, runtime, idle(1));
    expect(full.party.hp).toEqual([FENCER.hp?.max]);
  });

  it('an item without heal goes to the inventory, with a notice', () => {
    const runtime = withDrops(65536, 'gem');
    const world = start(runtime);
    const x = enemyX(world) as number;
    beat(world, runtime);
    world.entities.x[world.entities.slotOf(world.party.entityId)] = x;
    const outs = run(world, runtime, idle(2));
    expect(world.inventory).toEqual({ gem: 1 });
    expect(outs.flatMap((o) => o.notices)).toEqual([{ kind: 'pickup', itemId: 'gem', count: 1 }]);
  });

  it('blinks in its last ticks, goes after its lifetime, and goes when the room is entered', () => {
    const runtime = withDrops(65536);
    const world = start(runtime);
    beat(world, runtime);
    const shown: boolean[] = [];
    for (let i = 0; i < DROPS.lifetimeTicks + 5; i++) {
      const out = step(world, script().build(1)[0] as InputFrame, runtime);
      const sprite = out.render.sprites.find((s) => s.atlas === 'i');
      shown.push(sprite === undefined ? false : sprite.visible);
      if (sprite === undefined) break;
    }
    const gone = shown.lastIndexOf(false);
    // Drawn without a break until its last `blinkTicks`, blinking in them, then gone.
    const steady = shown.slice(0, DROPS.lifetimeTicks - DROPS.blinkTicks - 1);
    expect(steady.every((v) => v)).toBe(true);
    expect(shown.slice(-DROPS.blinkTicks).some((v) => !v)).toBe(true);
    expect(world.drops).toEqual([]);
    expect(gone).toBeGreaterThan(DROPS.lifetimeTicks - DROPS.blinkTicks - 2);

    const again = start(runtime);
    beat(again, runtime);
    expect(again.drops).toHaveLength(1);
    again.party.hp = [0];
    run(again, runtime, idle(1));
    expect(again.drops).toEqual([]);
  });

  it('is rolled with World.rng: the same seed gives the same result, chance 0 never drops', () => {
    const half = withDrops(32768);
    const outcome = (seed: number) => {
      const world = createWorld(half, {
        roomId: 'room',
        spawnId: 'start',
        // Spread over the 32 bits: small seeds give small first numbers.
        seed: Math.imul(seed, 0x9e3779b1) >>> 0,
        feelProfile: 'retro',
      });
      beat(world, half);
      return world.drops.length;
    };
    const results = Array.from({ length: 24 }, (_, i) => outcome(i + 1));
    expect(results).toContain(0);
    expect(results).toContain(1);
    expect(Array.from({ length: 24 }, (_, i) => outcome(i + 1))).toEqual(results);

    const never = withDrops(0);
    const world = start(never);
    const rng = world.rng;
    beat(world, never);
    expect(world.drops).toEqual([]);
    // Rolled all the same: the generator moved.
    expect(world.rng).not.toBe(rng);
  });
});

// ---- ADR-0026 (M3-4c): projectiles ----

describe('projectiles (ADR-0026)', () => {
  const SPORE: ProjectileDef = {
    id: 'spore',
    speed: fromPx(1),
    damage: 2,
    box: { w: fromPx(4), h: fromPx(4) },
    lifetimeTicks: 300,
    sprite: {
      atlas: 'p',
      frames: [
        { frame: 'p0', ticks: 3 },
        { frame: 'p1', ticks: 3 },
      ],
    },
  };
  const EVERY = 20;
  const shooter = (direction: 'facing' | 'player'): EnemyDef['behavior'] =>
    behaviorOf({
      fire: {
        actions: [{ type: 'shootEvery', ticks: EVERY, projectile: 'spore', direction }],
        transitions: [],
      },
    });
  const withShooter = (
    place: EnemyPlacement,
    direction: 'facing' | 'player' = 'facing',
    projectile: Partial<ProjectileDef> = {},
  ): PackRuntime => ({
    ...runtimeOf([place], { enemy: { behavior: shooter(direction) } }),
    projectiles: { spore: { ...SPORE, ...projectile } },
  });
  const velocity = (world: World) => {
    const p = world.projectiles[0];
    return p === undefined ? undefined : [p.vx, p.vy];
  };

  it('shoots every `ticks` of its state, from the middle of its box, ahead of it', () => {
    const runtime = withShooter(at(20, -1));
    const world = start(runtime);
    world.controller.invulnUntilTick = 10_000;
    run(world, runtime, idle(EVERY));
    expect(world.projectiles).toEqual([]);
    run(world, runtime, idle(1));
    expect(world.projectiles).toHaveLength(1);
    const p = world.projectiles[0] as { x: number; y: number; vx: number; bornTick: number };
    const box = BEETLE.collider;
    // Shot this tick, then moved once.
    expect(p.x).toBe(colX(20) + box.ox + (box.w >> 1) - SPORE.speed);
    expect(p.y).toBe(feetY + box.oy + (box.h >> 1));
    expect(velocity(world)).toEqual([-SPORE.speed, 0]);
    run(world, runtime, idle(EVERY));
    expect(world.projectiles.map((q) => q.seq)).toEqual([0, 1]);
  });

  it('aims at the player in eight directions, the diagonals at speed / sqrt 2', () => {
    const aim = (bodyCol: number, bodyRow: number) => {
      const runtime = withShooter(at(14, -1, fromPx(4 * T)), 'player');
      const { fall: _fall, ...still } = { ...BEETLE, behavior: shooter('player') };
      const flier: PackRuntime = { ...runtime, enemies: { beetle: still } };
      const world = start(flier);
      world.controller.invulnUntilTick = 10_000;
      const s = world.entities;
      const slot = s.slotOf(world.party.entityId);
      // Hold the body in place (no gravity effect between ticks matters for the aim).
      for (let i = 0; i <= EVERY; i++) {
        s.x[slot] = colX(bodyCol);
        s.y[slot] = fromPx(bodyRow * T);
        s.vy[slot] = 0;
        step(world, script().build(1)[0] as InputFrame, flier);
      }
      return velocity(world);
    };
    const d = Math.trunc((SPORE.speed * 181) / 256);
    // Level with it on the left: straight left.
    expect(aim(4, 4)).toEqual([-SPORE.speed, 0]);
    // Up and to the left at about 45 degrees: diagonal.
    expect(aim(11, 1)).toEqual([-d, -d]);
    // Right below it: straight down.
    expect(aim(14, 6)).toEqual([0, SPORE.speed]);
  });

  it('hits the body like an enemy, and passes through while the body cannot be hurt', () => {
    const runtime = withShooter(at(8, -1));
    const world = start(runtime);
    const full = world.party.hp[0] as number;
    let hitAt = -1;
    for (let i = 0; i < 200 && hitAt < 0; i++) {
      run(world, runtime, idle(1));
      if ((world.party.hp[0] as number) < full) hitAt = world.tick;
    }
    expect(world.party.hp[0]).toBe(full - SPORE.damage);
    expect(world.controller.invulnUntilTick).toBe(hitAt - 1 + COMBAT.player.invulnTicks);
    expect(world.projectiles.filter((p) => p.seq === 0)).toEqual([]);
    // The next ones fly through while it blinks.
    const blinking = world.party.hp[0];
    world.entities.x[world.entities.slotOf(world.party.entityId)] = colX(3);
    run(world, runtime, idle(COMBAT.player.invulnTicks - 2));
    expect(world.party.hp[0]).toBe(blinking);
  });

  it('is gone on a wall, not when flying along a floor, and when the sword touches it', () => {
    // From near the left wall, ahead to the left: gone after reaching it.
    const runtime = withShooter(at(3, -1), 'facing');
    const world = start(runtime);
    world.entities.x[world.entities.slotOf(world.party.entityId)] = colX(W - 4);
    run(world, runtime, idle(EVERY + 1));
    expect(world.projectiles).toHaveLength(1);
    // About two and a half tiles to the wall at one px a tick: gone within 40 ticks.
    run(world, runtime, idle(40));
    expect(world.projectiles.some((p) => p.seq === 0)).toBe(false);

    // A low projectile whose box rests on the floor flies on.
    const low = withShooter(at(20, -1), 'facing', { box: { w: fromPx(4), h: fromPx(4) } });
    const lowWorld = start(low);
    lowWorld.controller.invulnUntilTick = 10_000;
    run(lowWorld, low, idle(EVERY + 1));
    const p = lowWorld.projectiles[0] as { y: number };
    p.y = feetY - fromPx(2);
    run(lowWorld, low, idle(5));
    expect(lowWorld.projectiles).toHaveLength(1);

    // The sword clears one in front of the body.
    const swing = withShooter(at(7, -1));
    const sw = start(swing);
    sw.controller.facing = 1;
    run(sw, swing, idle(EVERY + 1));
    const q = sw.projectiles[0] as { x: number };
    const body = sw.entities.x[sw.entities.slotOf(sw.party.entityId)] as number;
    q.x = body + fromPx(15);
    run(sw, swing, script().tap('attack').build(4));
    expect(sw.projectiles).toEqual([]);
    expect(sw.party.hp[0]).toBe(FENCER.hp?.max);
  });

  it('goes after its lifetime and on entering a room; is in the hash', () => {
    const short = withShooter(at(20, -1, fromPx(4 * T)), 'facing', { lifetimeTicks: 10, speed: 0 });
    const world = start(short);
    run(world, short, idle(EVERY + 1));
    expect(world.projectiles).toHaveLength(1);
    const copy = cloneWorld(world);
    (copy.projectiles[0] as { x: number }).x += 1;
    expect(hashWorld(copy)).not.toEqual(hashWorld(world));
    run(world, short, idle(9));
    expect(world.projectiles).toEqual([]);

    const runtime = withShooter(at(20, -1));
    const again = start(runtime);
    run(again, runtime, idle(EVERY + 1));
    expect(again.projectiles).toHaveLength(1);
    again.party.hp = [0];
    run(again, runtime, idle(1));
    expect(again.projectiles).toEqual([]);
  });

  it('draws its frames in a loop from the tick it was shot, flipped when going left', () => {
    const runtime = withShooter(at(20, -1));
    const world = start(runtime);
    world.controller.invulnUntilTick = 10_000;
    run(world, runtime, idle(EVERY));
    const frames = run(world, runtime, idle(8)).map(
      (o) => o.render.sprites.find((sp) => sp.atlas === 'p') as { frame: string; flipX: boolean },
    );
    expect(frames.map((f) => f.frame)).toEqual(['p0', 'p0', 'p0', 'p1', 'p1', 'p1', 'p0', 'p0']);
    expect(frames.every((f) => f.flipX)).toBe(true);
  });
});
