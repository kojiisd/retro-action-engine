// Items used from the menu: going back to the save point last touched (ADR-0030). Expectations
// come from the fixture's rooms, save points and `roomTransition`, never fixed numbers in the
// engine. Names and values are fictional test data.
import { describe, expect, it } from 'vitest';
import { fromPx } from '../fx/fx';
import { hashWorld } from '../hash/hash';
import { EMPTY_FRAME, type InputFrame, useItemCommand, useItemTarget } from '../input/frame';
import { Recorder, runReplayHeadless } from '../replay/replay';
import { script } from '../replay/script';
import type {
  CharacterDef,
  GimmickPlacement,
  PackRuntime,
  RoomData,
  RoomTransitionDef,
} from '../runtime/pack';
import { GameSession, type InputSource } from '../session/session';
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
import { createWorld, type StepOutput, step } from './sim';
import { type ItemCheck, itemCheck, itemUsable } from './use-item';

const T = 16;
const W = 20;
const H = 8;
const FLOOR_ROW = H - 2;
const feet = (col: number) => ({ x: fromPx(col * T + T / 2), y: fromPx((FLOOR_ROW + 1) * T) });
const SAVE_COL = 12;
const savePoint = (objectId: number, heals?: false): GimmickPlacement => ({
  objectId,
  type: 'savePoint',
  rect: { x: fromPx(SAVE_COL * T), y: fromPx(FLOOR_ROW * T), w: fromPx(T), h: fromPx(T) },
  flag: `obj:room:${objectId}`,
  sprite: { atlas: 'o', frame: 'save' },
  ...(heals === false ? { heals } : {}),
});
const SAVE = savePoint(7);
const SAVE_SPAWN = savePointSpawnId(SAVE.objectId);
const sprite = {
  atlas: 'c',
  animations: { idle: { frames: [{ frame: 'f', ticks: 1 }], loop: true } },
};
const walker: CharacterDef = { ...WALKER, hp: { max: 10 }, sprite };
const swimmer: CharacterDef = { ...SWIMMER, hp: { max: 6 }, sprite };

function room(id: string, gimmicks: GimmickPlacement[], returnBlocked = false): RoomData {
  const grid = buildRoom(boxRoom(W, H), T);
  return {
    id,
    widthTiles: grid.widthTiles,
    heightTiles: grid.heightTiles,
    collision: grid.collision,
    tileClasses: TEST_TILE_CLASSES,
    spawns: {
      start: feet(3),
      ...Object.fromEntries(gimmicks.map((g) => [savePointSpawnId(g.objectId), feet(SAVE_COL)])),
    },
    gimmicks,
    ...(returnBlocked ? { returnBlocked } : {}),
  };
}

// `ring` goes back; `gem` has no use. The ring is second, so its command is index 1.
const RING = 1;
const GEM = 0;

function runtime(
  options: { save?: GimmickPlacement; transition?: RoomTransitionDef } = {},
): PackRuntime {
  const base = simRuntime({
    rows: boxRoom(W, H),
    spawn: [3, FLOOR_ROW],
    members: ['walker', 'swimmer'],
  });
  return {
    ...base,
    rooms: {
      room: room('room', [options.save ?? SAVE]),
      other: room('other', []),
      boss: room('boss', [], true),
    },
    characters: { walker, swimmer },
    items: {
      gem: { id: 'gem', kind: 'key', stack: 2 },
      ring: { id: 'ring', kind: 'key', stack: 1, returnsToSavePoint: true },
    },
    rules: {
      ...base.rules,
      hp: { scope: 'perCharacter', onDeath: 'switchToAlive', onAllDown: 'respawnAtSavePoint' },
    },
    ...(options.transition === undefined ? {} : { roomTransition: options.transition }),
  };
}

const start = (rt: PackRuntime, roomId = 'room'): World =>
  createWorld(rt, { roomId, spawnId: 'start', seed: 1, feelProfile: 'retro' });
const run = (world: World, rt: PackRuntime, frames: readonly InputFrame[]): StepOutput[] =>
  frames.map((frame) => step(world, frame, rt));
const use = (index: number): InputFrame => ({ ...EMPTY_FRAME, command: useItemCommand(index) });
const body = (world: World) => {
  const s = world.entities;
  const slot = s.slotOf(world.party.entityId);
  return { x: s.x[slot] as number, y: s.y[slot] as number };
};
/** A world in `roomId` that touched the save point in `room` and holds the ring. */
function afterSaving(rt: PackRuntime, roomId = 'other'): World {
  const world = start(rt, roomId);
  world.respawn = { roomId: 'room', spawnId: SAVE_SPAWN };
  world.inventory = { ring: 1 };
  return world;
}

describe('the use-item command (ADR-0030)', () => {
  it('names an item by its index in the pack, 0-255', () => {
    expect(useItemTarget(useItemCommand(3))).toBe(3);
    expect(useItemTarget(undefined)).toBeUndefined();
    expect(() => useItemCommand(256)).toThrow(RangeError);
  });
});

describe('going back to the save point (ADR-0030)', () => {
  it('takes the party to the save point last touched, in another room, and keeps the item', () => {
    const rt = runtime();
    const world = afterSaving(rt);
    world.party.hp = [3, 2];
    expect(itemUsable(world, rt, 'ring')).toBe(true);
    const [out] = run(world, rt, [use(RING)]);
    expect(world.roomId).toBe('room');
    expect(body(world)).toEqual(feet(SAVE_COL));
    expect(out?.render.room).toBe('room');
    expect(world.inventory).toEqual({ ring: 1 });
    // On the save point, which heals as a touch does.
    run(world, rt, script().build(1));
    expect(world.party.hp).toEqual([walker.hp?.max, swimmer.hp?.max]);
  });

  it('changes rooms as a warp does: dark, then into the room, stopped for lockTicks', () => {
    const transition: RoomTransitionDef = { effect: 'fade', lockTicks: 8 };
    const rt = runtime({ transition });
    const world = afterSaving(rt);
    const start = body(world);
    run(world, rt, [use(RING)]);
    expect(world.transition.phase).toBe('out');
    expect(itemUsable(world, rt, 'ring')).toBe(false);
    const dark = transition.lockTicks >> 1;
    run(
      world,
      rt,
      script()
        .hold('right', dark - 1)
        .build(dark - 1),
    );
    expect(world.roomId).toBe('other');
    expect(body(world)).toEqual(start);
    run(world, rt, script().build(1));
    expect(world.roomId).toBe('room');
    run(world, rt, script().build(transition.lockTicks - dark));
    expect(world.transition.phase).toBe('none');
    expect(body(world)).toEqual(feet(SAVE_COL));
  });

  it('works in the same room too, from the air', () => {
    const rt = runtime();
    const world = afterSaving(rt, 'room');
    run(world, rt, script().tap('jump').build(4));
    expect(body(world).y).toBeLessThan(feet(3).y);
    run(world, rt, [use(RING)]);
    expect(world.roomId).toBe('room');
    expect(body(world)).toEqual(feet(SAVE_COL));
  });

  it('leaves HP as it is at a save point with heals: false, which still marks the way back', () => {
    const quiet = savePoint(9, false);
    const rt = runtime({ save: quiet });
    const world = start(rt);
    world.party.hp = [3, 2];
    world.entities.x[world.entities.slotOf(world.party.entityId)] = feet(SAVE_COL).x;
    run(world, rt, script().build(1));
    expect(world.party.hp).toEqual([3, 2]);
    expect(world.respawn).toEqual({ roomId: 'room', spawnId: savePointSpawnId(quiet.objectId) });
    // Back there with the ring: still no heal.
    world.inventory = { ring: 1 };
    world.entities.x[world.entities.slotOf(world.party.entityId)] = feet(3).x;
    run(world, rt, [use(RING), ...script().build(2)]);
    expect(body(world)).toEqual(feet(SAVE_COL));
    expect(world.party.hp).toEqual([3, 2]);
  });

  it('cannot be used before any save point, without the ring, in a returnBlocked room, or for an item with no use', () => {
    const rt = runtime();
    const cases: Array<[ItemCheck, () => World, number]> = [
      [
        'noSavePoint',
        () => {
          const world = start(rt, 'other');
          world.inventory = { ring: 1 };
          return world;
        },
        RING,
      ],
      [
        'notHeld',
        () => {
          const world = afterSaving(rt);
          world.inventory = {};
          return world;
        },
        RING,
      ],
      ['blocked', () => afterSaving(rt, 'boss'), RING],
      [
        'noUse',
        () => {
          const world = afterSaving(rt);
          world.inventory = { ring: 1, gem: 1 };
          return world;
        },
        GEM,
      ],
    ];
    for (const [name, make, index] of cases) {
      const world = make();
      const itemId = Object.keys(rt.items ?? {})[index] as string;
      expect(itemCheck(world, rt, itemId), name).toBe(name);
      expect(itemUsable(world, rt, itemId), name).toBe(false);
      // The command is dropped: the tick runs as one without it.
      const twin = make();
      const right = script().hold('right', 1).build(1);
      run(world, rt, [{ ...(right[0] as InputFrame), command: useItemCommand(index) }]);
      run(twin, rt, right);
      expect(hashWorld(world), name).toEqual(hashWorld(twin));
    }
  });

  it('cannot be used while the active character is going down', () => {
    const rt = runtime();
    const world = afterSaving(rt);
    world.down = { phase: 'blink', since: world.tick };
    expect(itemCheck(world, rt, 'ring')).toBe('busy');
  });

  it('records the command in the replay, and the replay gives the same hashes', () => {
    const rt = runtime({ transition: { effect: 'fade', lockTicks: 6 } });
    const startState = {
      roomId: 'room',
      spawnId: 'start',
      seed: 1,
      feelProfile: 'retro',
      progress: {
        activeIndex: 0,
        hp: [walker.hp?.max ?? 0, swimmer.hp?.max ?? 0],
        inventory: { ring: 1 },
        flags: {},
        visited: {},
        respawn: null,
      },
    };
    // Walk over the save point to the far wall, come back a little, then use the ring.
    const frames: InputFrame[] = [
      ...script().hold('right', 240).build(240),
      ...script().hold('left', 20).build(20),
      use(RING),
      ...script().build(12),
    ];
    const recorder = new Recorder();
    const world = createWorld(rt, startState);
    const hashes = frames.map((frame) => {
      recorder.push(frame);
      step(world, frame, rt);
      return hashWorld(world);
    });
    expect(world.respawn).toEqual({ roomId: 'room', spawnId: SAVE_SPAWN });
    expect(body(world)).toEqual(feet(SAVE_COL));
    const file = recorder.toFile(rt, startState);
    expect(file.frames.filter((f) => f.length === 5)).toEqual([[1, 0, 0, 0, useItemCommand(RING)]]);
    const replayed = runReplayHeadless(file, rt, { checkpointEvery: 1 });
    expect(replayed.checkpoints.map((c) => c.hash)).toEqual(hashes);
  });
});

describe('GameSession.itemCheck (ADR-0030)', () => {
  const idle: InputSource = { nextFrame: () => EMPTY_FRAME };

  it('says whether the menu can use the item now', () => {
    const rt = runtime();
    const startState = { roomId: 'room', spawnId: 'start', seed: 1, feelProfile: 'retro' };
    const session = new GameSession(rt, startState, idle);
    expect(session.itemCheck('nothing')).toBe('noUse');
    // No ring yet, then a ring but no save point, then both.
    expect(session.itemCheck('ring')).toBe('notHeld');
    const progress = {
      activeIndex: 0,
      hp: [1, 1],
      inventory: { ring: 1 },
      flags: {},
      visited: {},
      respawn: null,
    };
    session.restart({ ...startState, progress });
    expect(session.itemCheck('ring')).toBe('noSavePoint');
    session.restart({
      ...startState,
      progress: { ...progress, respawn: { roomId: 'room', spawnId: SAVE_SPAWN } },
    });
    expect(session.itemCheck('ring')).toBe('ok');
  });
});
