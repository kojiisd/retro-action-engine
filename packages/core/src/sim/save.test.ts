// Save points and saved progress (ADR-0027). Expectations come from the fixture's rooms and
// characters, never fixed numbers in the engine. Names and values are fictional test data.
import { describe, expect, it } from 'vitest';
import { fromPx } from '../fx/fx';
import { hashWorld } from '../hash/hash';
import type { InputFrame } from '../input/frame';
import { script } from '../replay/script';
import type { CharacterDef, GimmickPlacement, PackRuntime, RoomData } from '../runtime/pack';
import {
  boxRoom,
  buildRoom,
  SWIMMER,
  simRuntime,
  TEST_TILE_CLASSES,
  WALKER,
} from '../test-support';
import type { World } from '../world/world';
import { savePointSpawnId } from './gimmicks';
import { progressOf } from './progress';
import { createWorld, type StepOutput, step } from './sim';

const T = 16;
const W = 20;
const H = 8;
const FLOOR_ROW = H - 2;
const feet = (col: number) => ({ x: fromPx(col * T + T / 2), y: fromPx((FLOOR_ROW + 1) * T) });
const SAVE_COL = 12;
const SAVE: GimmickPlacement = {
  objectId: 7,
  type: 'savePoint',
  rect: { x: fromPx(SAVE_COL * T), y: fromPx(FLOOR_ROW * T), w: fromPx(T), h: fromPx(T) },
  flag: 'obj:room:7',
  sprite: { atlas: 'o', frame: 'save' },
};
const sprite = {
  atlas: 'c',
  animations: { idle: { frames: [{ frame: 'f', ticks: 1 }], loop: true } },
};
const walker: CharacterDef = { ...WALKER, hp: { max: 10 }, sprite };
const swimmer: CharacterDef = { ...SWIMMER, hp: { max: 6 }, sprite };

function room(id: string, gimmicks: GimmickPlacement[]): RoomData {
  const grid = buildRoom(boxRoom(W, H), T);
  return {
    id,
    widthTiles: grid.widthTiles,
    heightTiles: grid.heightTiles,
    collision: grid.collision,
    tileClasses: TEST_TILE_CLASSES,
    spawns: {
      start: feet(3),
      // What the loader adds for each save point (pack, ADR-0027).
      ...Object.fromEntries(gimmicks.map((g) => [savePointSpawnId(g.objectId), feet(SAVE_COL)])),
    },
    gimmicks,
  };
}

function runtime(): PackRuntime {
  const base = simRuntime({
    rows: boxRoom(W, H),
    spawn: [3, FLOOR_ROW],
    members: ['walker', 'swimmer'],
  });
  return {
    ...base,
    rooms: { room: room('room', [SAVE]), other: room('other', []) },
    characters: { walker, swimmer },
    items: { gem: { id: 'gem', kind: 'key', stack: 2 } },
    rules: {
      ...base.rules,
      hp: { scope: 'perCharacter', onDeath: 'switchToAlive', onAllDown: 'respawnAtSavePoint' },
    },
  };
}

const start = (rt: PackRuntime, roomId = 'room', spawnId = 'start'): World =>
  createWorld(rt, { roomId, spawnId, seed: 1, feelProfile: 'retro' });
const run = (world: World, rt: PackRuntime, frames: readonly InputFrame[]): StepOutput[] =>
  frames.map((frame) => step(world, frame, rt));
const bodyX = (world: World) =>
  world.entities.x[world.entities.slotOf(world.party.entityId)] as number;
const toSave = (world: World) => {
  world.entities.x[world.entities.slotOf(world.party.entityId)] = feet(SAVE_COL).x;
};

describe('save points (ADR-0027)', () => {
  it('heal everyone (the downed get up) and become the point to come back to', () => {
    const rt = runtime();
    const world = start(rt);
    world.party.hp = [0, 2];
    world.party.activeIndex = 1;
    run(world, rt, script().build(2));
    expect(world.respawn).toBeNull();
    toSave(world);
    run(world, rt, script().build(1));
    expect(world.party.hp).toEqual([walker.hp?.max, swimmer.hp?.max]);
    expect(world.respawn).toEqual({ roomId: 'room', spawnId: savePointSpawnId(SAVE.objectId) });
  });

  it('offer to save on `up` from the ground, and only then', () => {
    const rt = runtime();
    const world = start(rt);
    toSave(world);
    const idle = run(world, rt, script().build(5)).flatMap((o) => o.notices);
    expect(idle).toEqual([]);
    const up = run(world, rt, script().tap('up').build(3)).flatMap((o) => o.notices);
    expect(up).toEqual([
      { kind: 'savePoint', roomId: 'room', spawnId: savePointSpawnId(SAVE.objectId) },
    ]);
    // Away from it, `up` does nothing.
    world.entities.x[world.entities.slotOf(world.party.entityId)] = feet(4).x;
    expect(run(world, rt, script().tap('up').build(3)).flatMap((o) => o.notices)).toEqual([]);
  });

  it('is where everyone comes back when all are down, from another room too', () => {
    const rt = runtime();
    const world = start(rt);
    toSave(world);
    run(world, rt, script().build(1));
    // Over in the other room, everyone goes down.
    const far = start(rt, 'other');
    far.respawn = world.respawn;
    far.party.hp = [0, 0];
    const [out] = run(far, rt, script().build(1));
    expect(far.roomId).toBe('room');
    expect(bodyX(far)).toBe(feet(SAVE_COL).x);
    expect(far.party.hp).toEqual([walker.hp?.max, swimmer.hp?.max]);
    expect(out?.render.room).toBe('room');
    // Without one: back where the party came in, as before.
    const none = start(rt, 'other');
    none.party.hp = [0, 0];
    run(none, rt, script().build(1));
    expect(none.roomId).toBe('other');
  });
});

describe('progress (ADR-0027)', () => {
  it('a game started from saved progress has it: party, HP, items, flags, map, save point', () => {
    const rt = runtime();
    const world = start(rt);
    toSave(world);
    run(world, rt, script().build(1));
    world.party.hp = [3, 6];
    world.party.activeIndex = 1;
    world.inventory = { gem: 2 };
    world.flags = { 'door:open': true, count: 3 };
    const progress = progressOf(world);
    const loaded = createWorld(rt, {
      roomId: 'room',
      spawnId: savePointSpawnId(SAVE.objectId),
      seed: 1,
      feelProfile: 'retro',
      progress,
    });
    expect(progressOf(loaded)).toEqual({ ...progress, visited: loaded.visited });
    expect(loaded.visited.room).toEqual(expect.arrayContaining(world.visited.room ?? []));
    expect(bodyX(loaded)).toBe(feet(SAVE_COL).x);
    // Plain JSON: it survives a round trip through text.
    expect(JSON.parse(JSON.stringify(progress))).toEqual(progress);
  });

  it('loading the same save twice and playing the same input gives the same hashes', () => {
    const rt = runtime();
    const world = start(rt);
    toSave(world);
    run(world, rt, script().hold('left', 20).build(30));
    world.inventory = { gem: 1 };
    const progress = progressOf(world);
    const load = () =>
      createWorld(rt, {
        roomId: 'room',
        spawnId: savePointSpawnId(SAVE.objectId),
        seed: 1,
        feelProfile: 'retro',
        progress,
      });
    const a = load();
    const b = load();
    const frames = script().hold('left', 30).tap('jump', { at: 10 }).build(60);
    const hashes = (w: World) =>
      frames.map((f) => {
        step(w, f, rt);
        return hashWorld(w);
      });
    const ha = hashes(a);
    const hb = hashes(b);
    expect(hb).toEqual(ha);
    // The save point to come back to is in the hash.
    const c = load();
    c.respawn = null;
    expect(hashWorld(c)).not.toEqual(hashWorld(load()));
  });

  it('refuses progress that does not fit the party or the pack, and drops unknown items', () => {
    const rt = runtime();
    const base = progressOf(start(rt));
    const load = (p: Partial<typeof base>) =>
      createWorld(rt, {
        roomId: 'room',
        spawnId: 'start',
        seed: 1,
        feelProfile: 'retro',
        progress: { ...base, ...p },
      });
    expect(() => load({ activeIndex: 2 })).toThrow(/activeIndex/);
    expect(() => load({ hp: [1] })).toThrow(/HP values/);
    expect(() => load({ hp: [99, 1] })).toThrow(/out of/);
    expect(() => load({ respawn: { roomId: 'attic', spawnId: 'x' } })).toThrow(/respawn/);
    expect(load({ inventory: { gem: 9, ghost: 1 } }).inventory).toEqual({ gem: 2 });
  });
});
