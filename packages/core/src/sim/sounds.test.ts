// Sound events (ADR-0033). Values are fictional test data; expectations come from the fixture.
import { describe, expect, it } from 'vitest';
import { fromPx } from '../fx/fx';
import { hashWorld } from '../hash/hash';
import type { InputFrame } from '../input/frame';
import { script } from '../replay/script';
import type {
  AnimationDef,
  CharacterDef,
  CombatRules,
  EnemyDef,
  EnemyPlacement,
  GimmickPlacement,
  PackRuntime,
  RoomData,
} from '../runtime/pack';
import { boxRoom, buildRoom, pxToFx, simRuntime, TEST_TILE_CLASSES, WALKER } from '../test-support';
import { cloneWorld, type World } from '../world/world';
import { createWorld, step } from './sim';
import { SOUND_EVENTS, type SoundEvent } from './sounds';

const T = 16;
const W = 24;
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
  abilityTags: ['break:test'],
  hp: { max: 20 },
  sprite: {
    atlas: 'c',
    animations: { idle: { frames: [{ frame: 'idle', ticks: 1 }], loop: true }, attack: SWING },
  },
};
const POST: EnemyDef = {
  id: 'post',
  hp: 2,
  damage: 3,
  collider: { w: fromPx(12), h: fromPx(10), ox: fromPx(-6), oy: fromPx(-10) },
  sprite: { atlas: 'e', animations: { idle: { frames: [{ frame: 'a', ticks: 1 }], loop: true } } },
  behavior: { initial: 'stay', states: { stay: { actions: [{ type: 'idle' }], transitions: [] } } },
};
const COMBAT: CombatRules = {
  swordDamage: 1,
  player: { invulnTicks: 40, stunTicks: 10, knockback: { x: pxToFx(1.5), y: fromPx(2) } },
  enemy: { invulnTicks: 8, stunTicks: 8, knockback: { x: pxToFx(1.5), y: fromPx(1) } },
};

function runtimeOf(enemies: EnemyPlacement[] = [], gimmicks: GimmickPlacement[] = []): PackRuntime {
  const rows = boxRoom(W, H);
  const base = simRuntime({ rows, spawn: [3, FLOOR_ROW], members: ['fencer'] });
  const grid = buildRoom(rows, T);
  const room: RoomData = {
    id: 'room',
    widthTiles: grid.widthTiles,
    heightTiles: grid.heightTiles,
    collision: grid.collision,
    tileClasses: TEST_TILE_CLASSES,
    spawns: { start: { x: colX(3), y: feetY } },
    enemies,
    gimmicks,
  };
  return {
    ...base,
    rooms: { room },
    characters: { ...base.characters, fencer: FENCER },
    enemies: { post: POST },
    rules: {
      ...base.rules,
      hp: { scope: 'perCharacter', onDeath: 'switchToAlive', onAllDown: 'respawnAtSavePoint' },
      combat: COMBAT,
    },
  };
}

const start = (runtime: PackRuntime): World =>
  createWorld(runtime, { roomId: 'room', spawnId: 'start', seed: 1, feelProfile: 'retro' });
const soundsOf = (world: World, runtime: PackRuntime, frames: readonly InputFrame[]) =>
  frames.map((frame) => step(world, frame, runtime).sounds);
const all = (ticks: ReadonlyArray<readonly SoundEvent[]>) => ticks.flat();

describe('sound events (ADR-0033)', () => {
  it('reports a jump on the take-off tick and a landing when the body is back on the floor', () => {
    const runtime = runtimeOf();
    const world = start(runtime);
    soundsOf(world, runtime, script().build(2));
    const ticks = soundsOf(world, runtime, script().tap('jump').build(120));
    expect(ticks[0]).toEqual(['jump']);
    expect(all(ticks).filter((e) => e === 'jump')).toHaveLength(1);
    const landed = ticks.findIndex((t) => t.includes('land'));
    expect(landed).toBeGreaterThan(0);
    expect(all(ticks.slice(landed + 1))).toEqual([]);
  });

  it('reports nothing while standing still', () => {
    const runtime = runtimeOf();
    const world = start(runtime);
    expect(all(soundsOf(world, runtime, script().build(60)))).toEqual([]);
  });

  it('reports the swing, the hit and the enemy beaten', () => {
    const runtime = runtimeOf([{ enemyId: 'post', x: colX(4), y: feetY, facing: -1 }]);
    const world = start(runtime);
    world.controller.invulnUntilTick = world.tick + 10_000;
    const enemy = world.enemies[0] as { id: number };
    const x0 = world.entities.x[world.entities.slotOf(enemy.id)] as number;
    const first = soundsOf(world, runtime, script().tap('attack').build(20));
    expect(first[0]).toEqual(['attack']);
    expect(all(first)).toContain('enemyHit');
    expect(all(first)).not.toContain('enemyDefeat');
    world.entities.x[world.entities.slotOf(enemy.id)] = x0;
    const second = all(soundsOf(world, runtime, script().tap('attack').build(20)));
    expect(second).toContain('enemyDefeat');
    expect(second).not.toContain('enemyHit');
    expect(world.enemies).toEqual([]);
  });

  it('reports the body hurt once, and its going down', () => {
    const runtime = runtimeOf([{ enemyId: 'post', x: colX(4), y: feetY, facing: -1 }]);
    const world = start(runtime);
    const ticks = soundsOf(world, runtime, script().hold('right', 20).build(20));
    expect(all(ticks).filter((e) => e === 'hurt')).toHaveLength(1);
    world.party.hp = [1];
    world.controller.invulnUntilTick = world.tick;
    const down = all(soundsOf(world, runtime, script().hold('right', 30).build(30)));
    expect(down).toContain('down');
    expect(down).not.toContain('heal');
  });

  it('reports a broken gimmick and a pressed switch once', () => {
    const rect = (col: number) => ({
      x: fromPx(col * T),
      y: fromPx(FLOOR_ROW * T),
      w: fromPx(T),
      h: fromPx(T),
    });
    const runtime = runtimeOf(
      [],
      [
        {
          objectId: 1,
          type: 'breakable',
          rect: rect(4),
          flag: 'rock',
          requiresAnyTag: ['break:test'],
        },
        { objectId: 2, type: 'switch', rect: rect(4), flag: 'lever' },
      ],
    );
    const world = start(runtime);
    const ticks = soundsOf(world, runtime, script().tap('attack').build(20));
    expect(all(ticks).filter((e) => e === 'break')).toHaveLength(1);
    expect(all(ticks).filter((e) => e === 'press')).toHaveLength(1);
    // Once in a tick, in the fixed order.
    const both = ticks.find((t) => t.includes('break')) as readonly SoundEvent[];
    expect(both).toEqual(SOUND_EVENTS.filter((e) => both.includes(e)));
  });

  it('never changes the World: the same run with the sounds read or not has the same hash', () => {
    const runtime = runtimeOf([{ enemyId: 'post', x: colX(6), y: feetY, facing: -1 }]);
    const a = start(runtime);
    const b = cloneWorld(a);
    const frames = script().hold('right', 40).tap('attack', { at: 20 }).tap('jump').build(90);
    const heard: SoundEvent[] = [];
    for (const frame of frames) heard.push(...step(a, frame, runtime).sounds);
    for (const frame of frames) step(b, frame, runtime);
    expect(heard.length).toBeGreaterThan(0);
    expect(hashWorld(a)).toEqual(hashWorld(b));
  });
});
