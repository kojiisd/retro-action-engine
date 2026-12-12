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
import { NEVER, type World } from '../world/world';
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
