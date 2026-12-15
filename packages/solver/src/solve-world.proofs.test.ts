// Proofs over the whole game (ADR-0029, A-3c1): rooms that can never be entered, footholds walled
// off from every entry, and footholds above every level the feet can stand on, with the wide
// estimate (every tag, open gimmicks, exits whatever they require) and the ladder rule.
import {
  type CharacterDef,
  type ExitDef,
  FX_ONE,
  type GimmickPlacement,
  type PackRuntime,
  type StartState,
} from '@retro-action-engine/core';
import { describe, expect, it } from 'vitest';
import { measureHopBound, measureRiseBound } from './probe';
import { solveWorld } from './solve-world';
import { placeAt, placeProblems, tileRect, worldRuntime } from './test-support';
import type { WorldReport } from './types';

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

const proofsOf = (report: WorldReport, roomId: string) =>
  report.rooms.find((room) => room.roomId === roomId)?.proofs;

/** Every unreached foothold with a proof has `riseNeeded` above `riseBound` when too high. */
function blockerProblems(report: WorldReport): string[] {
  const problems: string[] = [];
  for (const room of report.rooms) {
    for (const f of room.footholds) {
      const b = f.blocker;
      if (b === undefined) continue;
      if (f.status !== 'unreached') problems.push(`${room.roomId}/${f.id}: reached with a blocker`);
      if (b.reason === 'tooHigh' && !(b.riseNeeded > b.riseBound)) {
        problems.push(`${room.roomId}/${f.id}: too high by less than the bound`);
      }
    }
  }
  return problems;
}

describe('solveWorld: rooms that can never be entered (ADR-0029, A-3c1)', () => {
  const pack = worldRuntime({
    a: {
      rows: FLOOR,
      spawns: { start: [1, 4] },
      // The flag is never set, but the estimate ignores what exits require.
      exits: [exit('warp', tileRect(9, 4, 1, 1), 'b', 'in', { requiresFlag: 'never' })],
    },
    b: {
      rows: FLOOR,
      spawns: { in: [1, 4] },
      exits: [exit('warp', tileRect(9, 4, 1, 1), 'a', 'start')],
    },
    // Nothing leads here.
    c: {
      rows: FLOOR,
      spawns: { in: [1, 4] },
      exits: [exit('warp', tileRect(9, 4, 1, 1), 'a', 'start')],
    },
  });
  const report = solveWorld(pack, from('a'));

  it('proves the rooms no exit leads to, and only those', () => {
    expect(proofsOf(report, 'c')).toEqual({ noEntry: true, region: false, height: false });
    expect(placeAt(report, 'c', 3, 5).blocker).toEqual({ certainty: 'proven', reason: 'noEntry' });
    // Behind an exit that never opens: not entered, but not proven either.
    expect(report.rooms.find((room) => room.roomId === 'b')?.entered).toBe(false);
    expect(proofsOf(report, 'b')?.noEntry).toBe(false);
    expect(placeAt(report, 'b', 3, 5).blocker).toBeUndefined();
    expect(placeAt(report, 'a', 3, 5).status).toBe('reached');
    expect(blockerProblems(report)).toEqual([]);
  });

  it('counts where a saved game comes back as an entry', () => {
    const saved = solveWorld(pack, {
      ...from('a'),
      progress: {
        activeIndex: 0,
        hp: [],
        inventory: {},
        flags: {},
        visited: {},
        respawn: { roomId: 'c', spawnId: 'in' },
      },
    });
    expect(proofsOf(saved, 'c')?.noEntry).toBe(false);
    expect(placeAt(saved, 'c', 3, 5).blocker).toBeUndefined();
  });
});

describe('solveWorld: walls and heights in one room (ADR-0029, A-3c1)', () => {
  const rows = [
    '##########..',
    '#..#....===.',
    '#..#........',
    '####........',
    '............',
    '############',
  ];

  it('proves a pocket walled off and a shelf too high for a jump', () => {
    const pack = worldRuntime({ room: { rows, spawns: { start: [5, 4] } } });
    const report = solveWorld(pack, from('room'));
    expect(report.complete).toBe(true);
    expect(proofsOf(report, 'room')).toEqual({ noEntry: false, region: true, height: true });
    expect(placeAt(report, 'room', 1, 3).blocker).toEqual({
      certainty: 'proven',
      reason: 'enclosed',
    });
    const shelf = placeAt(report, 'room', 10, 1);
    expect(shelf.status).toBe('unreached');
    const rise = measureRiseBound(pack, pack.characters.walker as CharacterDef, 'retro');
    expect(shelf.blocker).toEqual({
      certainty: 'proven',
      reason: 'tooHigh',
      riseNeeded: 64 * FX_ONE,
      riseBound: rise,
    });
    expect(placeAt(report, 'room', 5, 5).status).toBe('reached');
    expect(blockerProblems(report)).toEqual([]);
    expect(placeProblems(pack, report)).toEqual([]);
  });

  it('counts the spawn of a save point the box can touch as an entry', () => {
    const save: GimmickPlacement = {
      objectId: 7,
      type: 'savePoint',
      rect: tileRect(6, 4, 1, 1),
      flag: 'obj:room:7',
    };
    // The pocket holds the save point's spawn: coming back there puts the box inside.
    const pack = worldRuntime({
      room: { rows, spawns: { start: [5, 4], 'save:7': [1, 2] }, gimmicks: [save] },
    });
    const report = solveWorld(pack, from('room'));
    expect(placeAt(report, 'room', 1, 3).blocker).toBeUndefined();
    expect(blockerProblems(report)).toEqual([]);
  });

  it('opens the tiles an item can open, held or not', () => {
    // A wall only a swimmer passes ('~'), with the far floor behind it.
    const wall = [
      '........~...',
      '........~...',
      '........~...',
      '........~...',
      '........~...',
      '############',
    ];
    const plain = worldRuntime({ room: { rows: wall, spawns: { start: [2, 4] } } });
    expect(placeAt(solveWorld(plain, from('room')), 'room', 10, 5).blocker).toMatchObject({
      reason: 'enclosed',
    });
    // The same room, but the pack has an item (placed nowhere) that lets its holder swim.
    const fins = worldRuntime(
      { room: { rows: wall, spawns: { start: [2, 4] } } },
      { items: { fins: { id: 'fins', kind: 'upgrade', grants: ['move:swim'], stack: 1 } } },
    );
    expect(placeAt(solveWorld(fins, from('room')), 'room', 10, 5).blocker).toBeUndefined();
  });
});

describe('solveWorld: floors only some tags stand on (ADR-0029, A-3c1)', () => {
  it('keeps a tile an item opens as a floor for those without it', () => {
    // A step only a swimmer passes through ('~'); the walker stands on it to reach the shelf.
    // An item that lets its holder swim exists, so the step is open in the estimate as well.
    const rows = [
      '............',
      '.........===',
      '............',
      '.......~....',
      '.......~....',
      '############',
    ];
    const pack = worldRuntime(
      { room: { rows, spawns: { start: [2, 4] } } },
      { items: { fins: { id: 'fins', kind: 'upgrade', grants: ['move:swim'], stack: 1 } } },
    );
    const report = solveWorld(pack, from('room'));
    expect(placeAt(report, 'room', 10, 1).status).toBe('reached');
    expect(placeProblems(pack, report)).toEqual([]);
  });
});

describe('solveWorld: gimmicks in the estimate (ADR-0029, A-3c1)', () => {
  it('treats a gate as open', () => {
    // A wall up to the ceiling with a gate that never opens; past it, a step up.
    const rows = [
      '......#.....',
      '......#.....',
      '......#.....',
      '............',
      '......######',
      '############',
    ];
    const gate: GimmickPlacement = {
      objectId: 4,
      type: 'gate',
      rect: tileRect(6, 3, 1, 1),
      flag: 'never',
    };
    const pack = worldRuntime({ room: { rows, spawns: { start: [2, 4] }, gimmicks: [gate] } });
    const report = solveWorld(pack, from('room'));
    // Not reached (the gate stays shut), but the estimate goes through it: no proof.
    expect(placeAt(report, 'room', 10, 4).status).toBe('unreached');
    expect(placeAt(report, 'room', 10, 4).blocker).toBeUndefined();
    expect(blockerProblems(report)).toEqual([]);
    expect(placeProblems(pack, report)).toEqual([]);
    // Without the gate, the same cell is a wall, and the far side is walled off.
    const shut = worldRuntime({
      room: {
        rows: rows.map((row, r) => (r === 3 ? '......#.....' : row)),
        spawns: { start: [2, 4] },
      },
    });
    expect(placeAt(solveWorld(shut, from('room')), 'room', 10, 4).blocker).toMatchObject({
      reason: 'enclosed',
    });
  });

  it('lets the top of a closed gate count as a level', () => {
    // The shelf is 64 px above the floor, 32 px above the gate's top.
    const rows = [
      '............',
      '.........===',
      '............',
      '............',
      '............',
      '############',
    ];
    const gate: GimmickPlacement = {
      objectId: 4,
      type: 'gate',
      rect: tileRect(7, 3, 1, 2),
      flag: 'never',
    };
    const pack = worldRuntime({ room: { rows, spawns: { start: [2, 4] }, gimmicks: [gate] } });
    const report = solveWorld(pack, from('room'));
    // From the gate's top the shelf is within a jump; the search finds the way, and the proof
    // must not deny it.
    expect(placeAt(report, 'room', 10, 1).status).toBe('reached');
    expect(placeProblems(pack, report)).toEqual([]);
    const bare = worldRuntime({ room: { rows, spawns: { start: [2, 4] } } });
    expect(placeAt(solveWorld(bare, from('room')), 'room', 10, 1).blocker).toMatchObject({
      reason: 'tooHigh',
    });
  });
});

describe('solveWorld: ladders in the height proof (ADR-0029, A-3c1)', () => {
  const rows = [
    '............',
    '.........===',
    '............',
    '............',
    '............',
    '####H.......',
    '....H.......',
    '....H.......',
    '....H.......',
    '....H.......',
    '....H.......',
    '############',
  ];
  const ladder = (climbJumpPx: number) => ({
    feel: { climbSpeed: FX_ONE, climbJumpVelocity: climbJumpPx * FX_ONE },
  });

  it('counts the ladder top, and the shelf above it stays out of reach', () => {
    const pack = worldRuntime({ room: { rows, spawns: { start: [8, 10] } } }, { base: ladder(2) });
    const report = solveWorld(pack, from('room'));
    expect(placeAt(report, 'room', 1, 5).status).toBe('reached');
    expect(placeAt(report, 'room', 10, 1).blocker).toMatchObject({ reason: 'tooHigh' });
    expect(blockerProblems(report)).toEqual([]);
    expect(placeProblems(pack, report)).toEqual([]);
  });

  it('counts a ladder the box can touch from a jump, though the feet stay below it', () => {
    // The ladder hangs 48 px above the floor: more than a jump, less than a jump and the
    // height of the box.
    const hanging = [
      '............',
      '............',
      '............',
      '............',
      '####H.......',
      '....H.......',
      '....H.......',
      '....H.......',
      '............',
      '............',
      '............',
      '############',
    ];
    const pack = worldRuntime(
      { room: { rows: hanging, spawns: { start: [8, 10] } } },
      { base: ladder(2) },
    );
    const walker = pack.characters.walker as CharacterDef;
    const rise = measureRiseBound(pack, walker, 'retro');
    expect(rise).toBeLessThan(48 * FX_ONE);
    expect(rise + walker.collider.h).toBeGreaterThan(48 * FX_ONE);
    const report = solveWorld(pack, from('room'));
    expect(placeAt(report, 'room', 1, 4).blocker).toBeUndefined();
    expect(blockerProblems(report)).toEqual([]);
    expect(placeProblems(pack, report)).toEqual([]);
  });

  it('uses the hop off a ladder when it rises more than a jump', () => {
    const walker = (pack: PackRuntime) => pack.characters.walker as CharacterDef;
    const weak = worldRuntime({ room: { rows, spawns: { start: [8, 10] } } }, { base: ladder(2) });
    const strong = worldRuntime(
      { room: { rows, spawns: { start: [8, 10] } } },
      { base: ladder(7) },
    );
    const hop = measureHopBound(strong, walker(strong), 'retro') as number;
    // 64 px from the ladder top to the shelf: more than a jump, less than the strong hop.
    expect(hop).toBeGreaterThan(64 * FX_ONE);
    expect(measureRiseBound(strong, walker(strong), 'retro')).toBeLessThan(64 * FX_ONE);
    expect(measureHopBound(weak, walker(weak), 'retro')).toBeLessThan(64 * FX_ONE);
    const report = solveWorld(strong, from('room'));
    expect(placeAt(report, 'room', 10, 1).blocker).toBeUndefined();
    expect(blockerProblems(report)).toEqual([]);
  });
});

describe('solveWorld: rooms without a height proof (ADR-0029, A-3c1)', () => {
  const rows = [
    '............',
    '.........===',
    '............',
    '............',
    '............',
    '############',
  ];

  it('leaves it out where there are medium tiles', () => {
    const pack = worldRuntime({ room: { rows, spawns: { start: [2, 4] } } });
    const room = pack.rooms.room as PackRuntime['rooms'][string];
    const collision = new Uint16Array(room.collision);
    collision[4 * room.widthTiles + 6] = 91;
    const wet: PackRuntime = {
      ...pack,
      rooms: {
        room: {
          ...room,
          collision,
          tileClasses: [...room.tileClasses, { id: 91, solid: 'none', medium: 'water' }],
        },
      },
    };
    const report = solveWorld(wet, from('room'));
    expect(proofsOf(report, 'room')).toEqual({
      noEntry: false,
      region: true,
      height: false,
      heightOff: 'media',
    });
    expect(placeAt(report, 'room', 10, 1).blocker).toBeUndefined();
  });

  it('leaves it out behind an edge exit, which keeps the speed', () => {
    const pack = worldRuntime({
      a: {
        rows: FLOOR,
        spawns: { start: [1, 4] },
        exits: [exit('edge', tileRect(11, 0, 1, 5), 'b', 'in')],
      },
      b: { rows, spawns: { in: [1, 4] } },
    });
    const report = solveWorld(pack, from('a'));
    expect(proofsOf(report, 'b')?.heightOff).toBe('edgeEntry');
    expect(proofsOf(report, 'a')?.height).toBe(true);
    expect(placeAt(report, 'b', 10, 1).blocker).toBeUndefined();
  });

  it('leaves it out when a switch puts the body back at the entry', () => {
    const pack = worldRuntime(
      { room: { rows, spawns: { start: [2, 4] } } },
      { base: { members: ['walker', 'swimmer'], switching: { placement: 'spawn' } } },
    );
    const report = solveWorld(pack, from('room'));
    expect(proofsOf(report, 'room')).toMatchObject({ region: true, heightOff: 'rules' });
    expect(placeAt(report, 'room', 10, 1).blocker).toBeUndefined();
  });

  it('gives no region proof when the boxes differ or an entry starts in a wall', () => {
    const small = { w: 8 * FX_ONE, h: 8 * FX_ONE, ox: -4 * FX_ONE, oy: -8 * FX_ONE };
    const pack = worldRuntime(
      { room: { rows, spawns: { start: [2, 4] } } },
      { base: { members: ['walker', 'swimmer'], switching: {}, swimmer: { collider: small } } },
    );
    expect(proofsOf(solveWorld(pack, from('room')), 'room')).toEqual({
      noEntry: false,
      region: false,
      height: false,
      regionOff: 'colliders',
      heightOff: 'noRegion',
    });
    const walled = worldRuntime({
      a: {
        rows: FLOOR,
        spawns: { start: [1, 4] },
        exits: [exit('warp', tileRect(9, 4, 1, 1), 'b', 'in')],
      },
      // The spawn's tile is solid.
      b: { rows, spawns: { in: [1, 5] } },
    });
    expect(proofsOf(solveWorld(walled, from('a')), 'b')).toMatchObject({
      region: false,
      regionOff: 'entryBlocked',
    });
  });

  it('keeps the region proof on a ladder when the box is wider than a tile', () => {
    // Grabbing centers the box only where it fits (ADR-0019, 2026-12-15).
    const wide = { w: 20 * FX_ONE, h: 14 * FX_ONE, ox: -10 * FX_ONE, oy: -14 * FX_ONE };
    const ladderRows = ['............', '....H.......', '....H.......', '############'];
    const pack = worldRuntime(
      { room: { rows: ladderRows, spawns: { start: [8, 2] } } },
      { base: { walker: { collider: wide } } },
    );
    const proofs = proofsOf(solveWorld(pack, from('room')), 'room');
    expect(proofs).toMatchObject({ region: true });
    expect(proofs).not.toHaveProperty('regionOff');
  });
});
