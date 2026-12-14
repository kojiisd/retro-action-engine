// Reachability over several rooms (ADR-0029, A-3a): exits, pickups, event zones and the HP
// rules, with every reached foothold and every stage backed by one replay from the game start.
import {
  type AnimationDef,
  actionMask,
  type CharacterDef,
  type CombatRules,
  createWorld,
  type EnemyDef,
  type ExitDef,
  type FeelProfile,
  FX_ONE,
  type PackRuntime,
  roomGrid,
  runReplayHeadless,
  type StartState,
} from '@retro-action-engine/core';
import { describe, expect, it } from 'vitest';
import { FootholdIndex, mergeFootholds } from './footholds';
import type { MemberPlan } from './search';
import { solveRoom } from './solve';
import { roomPlan, solveWorld } from './solve-world';
import { heldsOf, placeAt, placeProblems, scopeOf, tileRect, worldRuntime } from './test-support';
import type { StageReport, WorldReport } from './types';
import { verifyFromStart, WitnessError } from './witness';

const FLOOR = [
  '............',
  '............',
  '............',
  '............',
  '............',
  '############',
];

const from = (roomId: string, spawnId = 'start'): StartState => ({
  roomId,
  spawnId,
  seed: 1,
  feelProfile: 'retro',
});

const exit = (
  kind: ExitDef['kind'],
  rect: ExitDef['rect'],
  toRoomId: string,
  spawnId: string,
  more: Partial<ExitDef> = {},
): ExitDef => ({ kind, rect, toRoomId, spawnId, effect: 'cut', ...more });

const stageIn = (report: WorldReport, roomId: string) =>
  report.stages.find((stage) => stage.roomId === roomId);

/** The stages from the start to this one. */
function chain(report: WorldReport, stage: StageReport): StageReport[] {
  const list: StageReport[] = [];
  for (let at: StageReport | undefined = stage; at !== undefined; ) {
    list.unshift(at);
    const parent: number = at.parent;
    at = report.stages.find((s) => s.id === parent);
  }
  return list;
}

describe('solveWorld: exits (ADR-0018)', () => {
  // A door on the floor of the first room leads to a room with a shelf.
  const doorPack = worldRuntime(
    {
      a: {
        rows: FLOOR,
        spawns: { start: [1, 4] },
        exits: [exit('door', tileRect(9, 3, 1, 2), 'b', 'in')],
      },
      b: {
        rows: [
          '............',
          '............',
          '............',
          '......===...',
          '............',
          '############',
        ],
        spawns: { in: [1, 4] },
      },
    },
    { roomTransition: { effect: 'fade', lockTicks: 12 } },
  );
  const report = solveWorld(doorPack, from('a'));

  it('goes through a door with up, and solves the room behind it', () => {
    expect(report.complete).toBe(true);
    const b = stageIn(report, 'b');
    expect(b).toMatchObject({ cause: 'room', spawnId: 'in', parent: 0 });
    expect(report.rooms.map((room) => [room.roomId, room.entered])).toEqual([
      ['a', true],
      ['b', true],
    ]);
    expect(placeAt(report, 'b', 2, 5).status).toBe('reached');
    expect(placeAt(report, 'b', 7, 3).status).toBe('reached');
    // The way in pressed up: a door opens on `up` only.
    const up = actionMask('up');
    expect(
      heldsOf(b?.witness.replay ?? ({ frames: [] } as never)).some((h) => (h & up) !== 0),
    ).toBe(true);
  });

  it('backs every reached foothold and every stage with a replay from the start', () => {
    expect(placeProblems(doorPack, report)).toEqual([]);
    for (const stage of report.stages) {
      const end = runReplayHeadless(stage.witness.replay, doorPack).world;
      expect(end.roomId).toBe(stage.roomId);
      expect(stage.witness.ticks).toBe(end.tick);
    }
    expect(report.stats.replaysVerified).toBe(
      report.stages.length +
        report.rooms.flatMap((r) => r.footholds).filter((f) => f.status === 'reached').length,
    );
  });

  it('follows an edge exit and a warp, one room after the other', () => {
    const pack = worldRuntime({
      a: {
        rows: FLOOR,
        spawns: { start: [1, 4] },
        exits: [exit('edge', tileRect(11, 0, 1, 5), 'c', 'left')],
      },
      c: {
        rows: [
          '............',
          '............',
          '............',
          '.........#..',
          '.........#..',
          '############',
        ],
        spawns: { left: [0, 4] },
        // On top of the pillar: a jump gets there.
        exits: [exit('warp', tileRect(9, 2, 1, 1), 'd', 'start')],
      },
      d: { rows: FLOOR, spawns: { start: [5, 4] } },
    });
    const world = solveWorld(pack, from('a'));
    expect(world.complete).toBe(true);
    expect(world.rooms.every((room) => room.entered)).toBe(true);
    const d = stageIn(world, 'd') as StageReport;
    expect(chain(world, d).map((stage) => [stage.roomId, stage.cause])).toEqual([
      ['a', 'start'],
      ['c', 'room'],
      ['d', 'room'],
    ]);
    expect(placeAt(world, 'd', 0, 5).status).toBe('reached');
    expect(placeProblems(pack, world)).toEqual([]);
  });

  it('solves a room again for each spawn it is entered at', () => {
    // Two doors into one room split by a wall: each door leads to its own side.
    const wall = [
      '......#.....',
      '......#.....',
      '......#.....',
      '......#.....',
      '......#.....',
      '############',
    ];
    const pack = worldRuntime({
      a: {
        rows: FLOOR,
        spawns: { start: [5, 4] },
        exits: [
          exit('door', tileRect(1, 3, 1, 2), 'b', 'left'),
          exit('door', tileRect(10, 3, 1, 2), 'b', 'right'),
        ],
      },
      b: { rows: wall, spawns: { left: [2, 4], right: [9, 4] } },
    });
    const world = solveWorld(pack, from('a'));
    expect(world.stages.filter((s) => s.roomId === 'b').map((s) => s.spawnId)).toEqual([
      'left',
      'right',
    ]);
    expect(placeAt(world, 'b', 2, 5).status).toBe('reached');
    expect(placeAt(world, 'b', 9, 5).status).toBe('reached');
    expect(placeProblems(pack, world)).toEqual([]);
  });

  it('jumps across a pit whose bottom is an exit', () => {
    // A ledge under a low ceiling, a pit whose bottom warps away, and a far ledge: falling in
    // leaves the room, and only a jump from the very edge (or just after it) gets across.
    const pack = worldRuntime(
      {
        a: {
          rows: [
            '............',
            '............',
            '............',
            '#####.......',
            '............',
            '#####...####',
            '............',
            '############',
          ],
          spawns: { start: [1, 4] },
          exits: [exit('warp', tileRect(5, 6, 3, 1), 'away', 'start')],
        },
        away: { rows: FLOOR, spawns: { start: [5, 4] } },
      },
      // The body is as tall as the gap under the ceiling: not even a hop.
      {
        base: {
          walker: {
            collider: { w: 12 * FX_ONE, h: 16 * FX_ONE, ox: -6 * FX_ONE, oy: -16 * FX_ONE },
          },
        },
      },
    );
    const modern: StartState = { ...from('a'), feelProfile: 'modern' };
    const world = solveWorld(pack, modern);
    expect(stageIn(world, 'away')).toBeDefined();
    expect(placeAt(world, 'a', 9, 5).status).toBe('reached');
    expect(placeProblems(pack, world)).toEqual([]);
  });

  it('counts footholds of the terrain, not on top of a closed gate', () => {
    const pack = worldRuntime({
      room: {
        rows: FLOOR,
        spawns: { start: [1, 4] },
        gimmicks: [{ objectId: 4, type: 'gate', rect: tileRect(6, 3, 1, 2), flag: 'shut' }],
      },
    });
    const world = solveWorld(pack, from('room'));
    const room = world.rooms[0];
    // The floor is one foothold under the gate too, and the gate's top is none.
    expect(room?.footholds.map((f) => [f.row, f.colFrom, f.colTo])).toEqual([[5, 0, 11]]);
    expect(placeProblems(pack, world)).toEqual([]);
  });

  it('solves the rooms without their enemies', () => {
    const blocker: EnemyDef = {
      id: 'blocker',
      hp: 2,
      damage: 1,
      collider: { w: 12 * FX_ONE, h: 16 * FX_ONE, ox: -6 * FX_ONE, oy: -16 * FX_ONE },
      sprite: {
        atlas: 'e',
        animations: { idle: { frames: [{ frame: 'f', ticks: 1 }], loop: true } },
      },
      behavior: {
        initial: 'stand',
        states: { stand: { actions: [{ type: 'idle' }], transitions: [] } },
      },
    };
    const combat: CombatRules = {
      swordDamage: 1,
      player: { invulnTicks: 30, stunTicks: 10, knockback: { x: 4 * FX_ONE, y: 2 * FX_ONE } },
      enemy: { invulnTicks: 8, stunTicks: 8, knockback: { x: FX_ONE, y: FX_ONE } },
    };
    const b = doorPack.rooms.b as PackRuntime['rooms'][string];
    // The enemy stands right where the door leads.
    const guarded: PackRuntime = {
      ...doorPack,
      enemies: { blocker },
      rules: { ...doorPack.rules, combat },
      rooms: {
        ...doorPack.rooms,
        b: { ...b, enemies: [{ enemyId: 'blocker', x: 40 * FX_ONE, y: 80 * FX_ONE, facing: -1 }] },
      },
    };
    // The same search and witnesses; only the room with the enemy loses its height proof (A-3c1).
    const withEnemy = solveWorld(guarded, from('a'));
    expect(withEnemy.rooms.find((r) => r.roomId === 'b')?.proofs).toEqual({
      noEntry: false,
      region: true,
      height: false,
      heightOff: 'enemies',
    });
    const expected = {
      ...report,
      rooms: report.rooms.map((r) =>
        r.roomId === 'b'
          ? { ...r, proofs: { noEntry: false, region: true, height: false, heightOff: 'enemies' } }
          : r,
      ),
    };
    expect(JSON.stringify(withEnemy)).toBe(JSON.stringify(expected));
  });

  it('stops at the step limit and says so', () => {
    const cut = solveWorld(doorPack, from('a'), { maxSteps: 2_000 });
    expect(cut.complete).toBe(false);
    expect(cut.totals.steps).toBeLessThanOrEqual(2_000);
  });

  it('stops at the node limit and says so', () => {
    const cut = solveWorld(doorPack, from('a'), { maxNodes: 2 });
    expect(cut.complete).toBe(false);
    expect(cut.stages.some((stage) => !stage.complete)).toBe(true);
  });

  it('stops at the stage limit and says so', () => {
    const cut = solveWorld(doorPack, from('a'), { maxStages: 1 });
    expect(cut.complete).toBe(false);
    expect(cut.rooms.find((room) => room.roomId === 'b')?.entered).toBe(false);
    expect(placeAt(cut, 'b', 2, 5).status).toBe('unreached');
  });

  it('gives the same report for the same input', () => {
    expect(JSON.stringify(solveWorld(doorPack, from('a')))).toBe(JSON.stringify(report));
  });
});

describe('solveWorld: items and flags (ADR-0021)', () => {
  // A column of water the walker cannot pass, from the top of the room to the floor.
  const water = [
    '.......~....',
    '.......~....',
    '.......~....',
    '.......~....',
    '.......~....',
    '############',
  ];
  const items: PackRuntime['items'] = {
    fins: { id: 'fins', kind: 'upgrade', grants: ['move:swim'], stack: 1 },
  };

  it('picks up an item that grants a tag, and gets past what the tag opens', () => {
    const pack = worldRuntime(
      {
        room: {
          rows: water,
          spawns: { start: [1, 4] },
          gimmicks: [
            {
              objectId: 1,
              type: 'pickup',
              rect: tileRect(3, 4, 1, 1),
              flag: 'obj:room:1',
              itemId: 'fins',
              count: 1,
            },
          ],
        },
      },
      { items },
    );
    // One room alone: the pickup is taken out, and the far side stays out of reach.
    const room = scopeOf(solveRoom(pack, from('room')), 'walker');
    expect(
      room.footholds.find((f) => f.row === 5 && f.colFrom <= 10 && 10 <= f.colTo)?.status,
    ).toBe('unreached');

    const report = solveWorld(pack, from('room'));
    expect(report.complete).toBe(true);
    expect(placeAt(report, 'room', 10, 5).status).toBe('reached');
    expect(report.stages.map((stage) => [stage.cause, stage.inventory, stage.flags])).toEqual([
      ['start', {}, {}],
      ['state', { fins: 1 }, { 'obj:room:1': true }],
    ]);
    expect(placeProblems(pack, report)).toEqual([]);
  });

  it('starts the next stage at once when the first landing changes the key state', () => {
    // The spawn is in the air, right over the item.
    const pack = worldRuntime(
      {
        room: {
          rows: water,
          spawns: { start: [3, 1] },
          gimmicks: [
            {
              objectId: 1,
              type: 'pickup',
              rect: tileRect(3, 4, 1, 1),
              flag: 'obj:room:1',
              itemId: 'fins',
              count: 1,
            },
          ],
        },
      },
      { items },
    );
    const report = solveWorld(pack, from('room'));
    expect(report.stages.map((stage) => [stage.cause, stage.nodes > 0])).toEqual([
      ['start', false],
      ['state', true],
    ]);
    expect(report.stages[1]?.inventory).toEqual({ fins: 1 });
    expect(placeAt(report, 'room', 10, 5).status).toBe('reached');
    expect(placeProblems(pack, report)).toEqual([]);
  });

  it('starts a stage when only the items change', () => {
    // An event zone that gives the item and sets no flag.
    const pack = worldRuntime(
      {
        room: {
          rows: water,
          spawns: { start: [1, 4] },
          zones: [
            {
              objectId: 2,
              rect: tileRect(4, 4, 1, 1),
              trigger: 'onZoneEnter',
              conditions: [],
              actions: [{ giveItem: 'fins' }],
            },
          ],
        },
      },
      { items },
    );
    const report = solveWorld(pack, from('room'));
    expect(report.stages.map((stage) => [stage.cause, stage.inventory, stage.flags])).toEqual([
      ['start', {}, {}],
      ['state', { fins: 1 }, {}],
    ]);
    expect(placeAt(report, 'room', 10, 5).status).toBe('reached');
  });

  it('keeps one stage per key state for a party that can switch', () => {
    // Either member can touch the save point: the party switches within a stage.
    const pack = worldRuntime(
      {
        room: {
          rows: FLOOR,
          spawns: { start: [1, 4], 'save:3': [6, 4] },
          gimmicks: [
            { objectId: 3, type: 'savePoint', rect: tileRect(6, 4, 1, 1), flag: 'obj:room:3' },
          ],
        },
      },
      { base: { members: ['walker', 'swimmer'], switching: { cooldownTicks: 0 } } },
    );
    const report = solveWorld(pack, from('room'));
    expect(report.stages.map((stage) => stage.cause)).toEqual(['start', 'state']);
  });

  it('opens an exit with a flag an event zone sets', () => {
    const rooms = (zone: boolean) => ({
      room: {
        rows: FLOOR,
        spawns: { start: [6, 4] as const },
        exits: [exit('warp', tileRect(10, 4, 1, 1), 'next', 'start', { requiresFlag: 'lever' })],
        ...(zone
          ? {
              zones: [
                {
                  objectId: 2,
                  rect: tileRect(1, 4, 1, 1),
                  trigger: 'onZoneEnter' as const,
                  conditions: [],
                  actions: [{ setFlag: 'lever' }],
                },
              ],
            }
          : {}),
      },
      next: { rows: FLOOR, spawns: { start: [5, 4] as const } },
    });
    const closed = solveWorld(worldRuntime(rooms(false)), from('room'));
    expect(closed.complete).toBe(true);
    expect(stageIn(closed, 'next')).toBeUndefined();

    const pack = worldRuntime(rooms(true));
    const open = solveWorld(pack, from('room'));
    const next = stageIn(open, 'next') as StageReport;
    expect(chain(open, next).map((stage) => [stage.roomId, stage.cause, stage.flags])).toEqual([
      ['room', 'start', {}],
      ['room', 'state', { lever: true }],
      ['next', 'room', { lever: true }],
    ]);
    expect(placeProblems(pack, open)).toEqual([]);
  });
});

describe('solveWorld: the gate (ADR-0029)', () => {
  // A shelf to jump on: its witness has inputs to take away.
  const shelf = [...FLOOR];
  shelf[3] = '......===...';
  const pack = worldRuntime({ room: { rows: shelf, spawns: { start: [1, 4] } } });
  const start = from('room');
  const report = solveWorld(pack, start);
  const place = placeAt(report, 'room', 7, 3);
  const helds = heldsOf(place.witness?.replay ?? ({ frames: [] } as never));
  const expected = runReplayHeadless(place.witness?.replay as never, pack).world;
  const grid = roomGrid(pack, 'room');
  const index = new FootholdIndex(grid, [pack.characters.walker as never]);
  const terrain = { grid, index, ...mergeFootholds(index, ['walker']) };
  const run = terrain.runs.findIndex((f) => f.row === 3);
  const floor = terrain.runs.findIndex((f) => f.row === 5);

  it('passes the witness the search gave', () => {
    expect(helds.length).toBeGreaterThan(0);
    expect(() => verifyFromStart(pack, start, helds, expected, { ...terrain, run })).not.toThrow();
  });

  it('refuses a replay that ends in another state', () => {
    expect(() => verifyFromStart(pack, start, helds.slice(0, -1), expected)).toThrow(WitnessError);
    expect(() => verifyFromStart(pack, start, helds, createWorld(pack, start))).toThrow(
      WitnessError,
    );
  });

  it('refuses a replay that ends off the foothold', () => {
    expect(() => verifyFromStart(pack, start, helds, expected, { ...terrain, run: floor })).toThrow(
      WitnessError,
    );
  });
});

describe('solveWorld: HP as the pack has it (ADR-0029)', () => {
  // A low corridor of spikes between the start and a lower floor: no jumping over it.
  const rows = [
    '...######...',
    '...######...',
    '...######...',
    '...^^^^^^...',
    '...^^^^^^...',
    '#########...',
    '############',
  ];
  const pack = (damage: number, hp: NonNullable<PackRuntime['rules']['hp']>) =>
    worldRuntime(
      { room: { rows, spawns: { start: [1, 4] } } },
      {
        base: { walker: { hp: { max: 100 } } },
        rules: { hp, hazards: { spikes: { damage, intervalTicks: 1 } } },
      },
    );

  it('crosses when the body lives through it', () => {
    const runtime = pack(1, {
      scope: 'perCharacter',
      onDeath: 'switchToAlive',
      onAllDown: 'gameOver',
    });
    const report = solveWorld(runtime, from('room'));
    expect(placeAt(report, 'room', 10, 6).status).toBe('reached');
    expect(report.stats.gameOvers).toBe(0);
    expect(placeProblems(runtime, report)).toEqual([]);
  });

  it('counts a game over as a dead end', () => {
    const runtime = pack(10, {
      scope: 'perCharacter',
      onDeath: 'switchToAlive',
      onAllDown: 'gameOver',
    });
    const report = solveWorld(runtime, from('room'));
    expect(report.complete).toBe(true);
    expect(placeAt(report, 'room', 10, 6).status).toBe('unreached');
    expect(placeAt(report, 'room', 1, 5).status).toBe('reached');
    expect(report.stats.gameOvers).toBeGreaterThan(0);
  });

  it('comes back at the entry after the going-down effect, and goes on from there', () => {
    const runtime = pack(10, {
      scope: 'perCharacter',
      onDeath: 'respawnAtSavePoint',
      onAllDown: 'respawnAtSavePoint',
      down: { blinkTicks: 6, fallTicks: 6 },
    });
    const report = solveWorld(runtime, from('room'));
    expect(report.complete).toBe(true);
    expect(placeAt(report, 'room', 10, 6).status).toBe('unreached');
    expect(report.stats.gameOvers).toBe(0);
    // Coming back at the entry changes no key: one stage.
    expect(report.stages).toHaveLength(1);
    expect(placeProblems(runtime, report)).toEqual([]);
  });

  it('comes back at the save point, in the room it is in', () => {
    // A save point on the way to a door; behind the door, a floor of spikes.
    const runtime = worldRuntime(
      {
        a: {
          rows: FLOOR,
          spawns: { start: [1, 4], 'save:3': [5, 4] },
          gimmicks: [
            { objectId: 3, type: 'savePoint', rect: tileRect(5, 4, 1, 1), flag: 'obj:a:3' },
          ],
          exits: [exit('door', tileRect(9, 3, 1, 2), 'b', 'in')],
        },
        b: {
          rows: [
            '............',
            '............',
            '............',
            '....^^^^^^^^',
            '....^^^^^^^^',
            '############',
          ],
          spawns: { in: [1, 4] },
        },
      },
      {
        base: { walker: { hp: { max: 100 } } },
        rules: {
          hp: {
            scope: 'perCharacter',
            onDeath: 'respawnAtSavePoint',
            onAllDown: 'respawnAtSavePoint',
          },
          hazards: { spikes: { damage: 10, intervalTicks: 1 } },
        },
      },
    );
    const report = solveWorld(runtime, from('a'));
    expect(report.complete).toBe(true);
    const saved = { roomId: 'a', spawnId: 'save:3' };
    const back = report.stages.find((s) => s.roomId === 'a' && s.spawnId === 'save:3');
    expect(back).toMatchObject({ cause: 'room', respawn: saved });
    expect(chain(report, back as StageReport).map((s) => [s.roomId, s.cause, s.respawn])).toEqual([
      ['a', 'start', null],
      ['a', 'state', saved],
      ['b', 'room', saved],
      ['a', 'room', saved],
    ]);
    expect(placeProblems(runtime, report)).toEqual([]);
  });
});

describe('solveWorld: the sword and ladders (ADR-0029, A-3b)', () => {
  // A swing whose box reaches one tile ahead of the body, at the height of the two tiles above
  // the floor (the body is 12 x 14 px).
  const swing: AnimationDef = {
    frames: [
      { frame: 'wind', ticks: 2 },
      {
        frame: 'slash',
        ticks: 4,
        hitbox: { x: 4 * FX_ONE, y: -20 * FX_ONE, w: 12 * FX_ONE, h: 10 * FX_ONE },
      },
      { frame: 'rest', ticks: 2 },
    ],
    loop: false,
  };
  const fencer: Partial<CharacterDef> = {
    abilityTags: ['break:test'],
    sprite: {
      atlas: 'c',
      animations: {
        idle: { frames: [{ frame: 'idle', ticks: 1 }], loop: true },
        attack: swing,
      },
    },
  };
  // A corridor two tiles high: nothing jumps over a block that fills it. Past column 6 the
  // floor is a row lower, so the far side is a foothold of its own.
  const corridor = [
    '############',
    '############',
    '############',
    '#..........#',
    '#..........#',
    '#######....#',
    '############',
  ];
  const rock = {
    objectId: 1,
    type: 'breakable',
    rect: tileRect(6, 3, 1, 2),
    flag: 'obj:room:1',
    requiresAnyTag: ['break:test'],
    sprite: { atlas: 'o', frame: 'rock' },
  } as const;

  it('breaks a rock with the sword, and stands beyond it', () => {
    const pack = worldRuntime(
      { room: { rows: corridor, spawns: { start: [2, 4] }, gimmicks: [rock] } },
      { base: { walker: fencer } },
    );
    const report = solveWorld(pack, from('room'));
    expect(report.complete).toBe(true);
    expect(placeAt(report, 'room', 9, 6).status).toBe('reached');
    expect(report.stages.map((stage) => [stage.cause, stage.flags])).toEqual([
      ['start', {}],
      ['state', { 'obj:room:1': true }],
    ]);
    expect(placeProblems(pack, report)).toEqual([]);
  });

  it('does not swing without an attack animation', () => {
    const pack = worldRuntime({
      room: { rows: corridor, spawns: { start: [2, 4] }, gimmicks: [rock] },
    });
    const report = solveWorld(pack, from('room'));
    expect(report.complete).toBe(true);
    expect(placeAt(report, 'room', 9, 6).status).toBe('unreached');
    expect(report.stages).toHaveLength(1);
  });

  it('strikes a switch in the wall behind it, and goes through the gate it opens', () => {
    // The switch is set in the left wall: only a swing to the left reaches it.
    const pack = worldRuntime(
      {
        room: {
          rows: corridor,
          spawns: { start: [4, 4] },
          gimmicks: [
            {
              objectId: 1,
              type: 'switch',
              rect: tileRect(0, 4, 1, 1),
              flag: 'open',
              sprite: { atlas: 'o', frame: 'off' },
              spriteOn: { atlas: 'o', frame: 'on' },
            },
            {
              objectId: 2,
              type: 'gate',
              rect: tileRect(6, 3, 1, 2),
              flag: 'open',
              sprite: { atlas: 'o', frame: 'gate' },
            },
          ],
        },
      },
      { base: { walker: fencer } },
    );
    const report = solveWorld(pack, from('room'));
    expect(report.complete).toBe(true);
    expect(placeAt(report, 'room', 9, 6).status).toBe('reached');
    expect(report.stages.map((stage) => [stage.cause, stage.flags])).toEqual([
      ['start', {}],
      ['state', { open: true }],
    ]);
    expect(placeProblems(pack, report)).toEqual([]);
  });

  // Climbing at 1 px a tick; a jump rises less than three tiles (RETRO_PX: 4.5 and 0.25).
  const climbing = { feel: { climbSpeed: FX_ONE, climbJumpVelocity: 2 * FX_ONE } };

  it('climbs one tile per macro, at the profile climbing speed', () => {
    const rows = ['....', '..H.', '..H.', '####'];
    const pack = worldRuntime({ room: { rows, spawns: { start: [1, 2] } } }, { base: climbing });
    const walker = pack.characters.walker as CharacterDef;
    const plan = roomPlan(pack, 'room', {
      character: walker,
      feel: { ...(pack.feel.retro as FeelProfile) },
      ground: [],
    } as unknown as MemberPlan);
    // 16 px tiles at 1 px a tick.
    expect(plan.climbTicks).toBe(16);
    expect(plan.ground.map((macro) => macro.kind)).toEqual(['grab', 'grab']);
    expect(plan.ladder?.map((macro) => macro.kind)).toEqual([
      'climb',
      'climb',
      'letGo',
      'letGo',
      'letGo',
    ]);
  });

  it('climbs a ladder to a shelf it cannot jump to', () => {
    const rows = [
      '............',
      '............',
      '............',
      '............',
      '####H.......',
      '....H.......',
      '....H.......',
      '....H.......',
      '....H.......',
      '############',
    ];
    const pack = worldRuntime({ room: { rows, spawns: { start: [8, 8] } } }, { base: climbing });
    const report = solveWorld(pack, from('room'));
    expect(report.complete).toBe(true);
    expect(placeAt(report, 'room', 1, 4).status).toBe('reached');
    expect(placeProblems(pack, report)).toEqual([]);

    // Without a climbing speed the ladder cannot be held, and the shelf stays out of reach.
    const plain = worldRuntime({ room: { rows, spawns: { start: [8, 8] } } });
    expect(placeAt(solveWorld(plain, from('room')), 'room', 1, 4).status).toBe('unreached');
  });

  it('lets go of a ladder partway up, onto a shelf beside it', () => {
    // The ladder runs up a shaft to the top of the room: no top rung to stand on, and only one
    // opening to the side, over the shelf.
    const rows = [
      '...#H#......',
      '...#H#......',
      '...#H#......',
      '...#H#......',
      '...#H.......',
      '...#H.......',
      '...#H.######',
      '....H.......',
      '....H.......',
      '############',
    ];
    const pack = worldRuntime({ room: { rows, spawns: { start: [8, 8] } } }, { base: climbing });
    const report = solveWorld(pack, from('room'));
    expect(report.complete).toBe(true);
    const shelf = placeAt(report, 'room', 8, 6);
    expect(shelf.status).toBe('reached');
    expect(placeProblems(pack, report)).toEqual([]);
    // The last press before landing is the jump off the ladder, steered to the right.
    const helds = heldsOf(shelf.witness?.replay as never);
    const jump = actionMask('jump');
    expect(helds.some((held) => (held & jump) !== 0)).toBe(true);
  });
});
