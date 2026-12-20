// Stuck stages (A-3c2, ADR-0029): from each stage, a verified way back to the room the game
// starts in, through exits, respawns and the return item (ADR-0030), or "not found".
import {
  type AnimationDef,
  type CharacterDef,
  type ExitDef,
  FX_ONE,
  type GimmickPlacement,
  type PackRuntime,
  runReplayHeadless,
  type StartState,
  useItemTarget,
} from '@retro-action-engine/core';
import { describe, expect, it } from 'vitest';
import { solveWorld } from './solve-world';
import { placeProblems, tileRect, type WorldRoomFixture, worldRuntime } from './test-support';
import type { StageReport, WorldReport } from './types';

const FLOOR = [
  '............',
  '............',
  '............',
  '............',
  '............',
  '############',
];

const from = (roomId: string): StartState => ({
  roomId,
  spawnId: 'start',
  seed: 1,
  feelProfile: 'retro',
});

const exit = (
  kind: ExitDef['kind'],
  rect: ExitDef['rect'],
  toRoomId: string,
  spawnId: string,
): ExitDef => ({ kind, rect, toRoomId, spawnId, effect: 'cut' });

// The ring is the third item: before it, an item with no use and another return item the party
// never holds (the command names the one the rules let the party use).
const items: PackRuntime['items'] = {
  map: { id: 'map', kind: 'key', stack: 1 },
  charm: { id: 'charm', kind: 'key', stack: 1, returnsToSavePoint: true },
  ring: { id: 'ring', kind: 'key', stack: 1, returnsToSavePoint: true },
};

const ringPickup: GimmickPlacement = {
  objectId: 2,
  type: 'pickup',
  rect: tileRect(3, 4, 1, 1),
  flag: 'obj:a:2',
  itemId: 'ring',
  count: 1,
};
const savePoint: GimmickPlacement = {
  objectId: 3,
  type: 'savePoint',
  rect: tileRect(5, 4, 1, 1),
  flag: 'obj:a:3',
};

/**
 * The first room: the ring (when `ring`) and a save point on the floor, then a warp at the far
 * right into room `b`. Walking to the warp goes over both; jumps can leave out either.
 */
function pack(b: Partial<WorldRoomFixture>, ring = true): PackRuntime {
  return worldRuntime(
    {
      a: {
        rows: FLOOR,
        spawns: { start: [1, 4], 'save:3': [5, 4], back: [8, 4] },
        gimmicks: ring ? [ringPickup, savePoint] : [savePoint],
        exits: [exit('warp', tileRect(10, 4, 1, 1), 'b', 'in')],
      },
      b: { rows: FLOOR, spawns: { in: [1, 4] }, ...b },
    },
    { items },
  );
}

const stagesIn = (report: WorldReport, roomId: string) =>
  report.stages.filter((stage) => stage.roomId === roomId);

/** The replay of a verified way back, run by core alone, ends in the first room. */
function endsHome(runtime: PackRuntime, stage: StageReport, home = 'a') {
  if (stage.return.status !== 'verified') return false;
  const end = runReplayHeadless(stage.return.witness.replay, runtime).world;
  return end.roomId === home && end.tick === stage.return.witness.ticks;
}

/** Commands in a replay (run-length entries carry one as their fifth value). */
const commandsOf = (stage: StageReport) =>
  stage.return.status === 'verified'
    ? stage.return.witness.replay.frames.flatMap((run) => (run[4] === undefined ? [] : [run[4]]))
    : [];

describe('solveWorld: stuck stages (A-3c2)', () => {
  it('reports a room with no way out as stuck', () => {
    const runtime = pack({}, false);
    const report = solveWorld(runtime, from('a'));
    expect(report.complete).toBe(true);
    const b = stagesIn(report, 'b');
    expect(b.length).toBeGreaterThan(0);
    for (const stage of b) expect(stage.return).toEqual({ status: 'notFound', explored: true });
    for (const stage of stagesIn(report, 'a')) expect(stage.return).toEqual({ status: 'home' });
    expect(report.stuck).toEqual(b.map((stage) => stage.id));
    expect(report.stats.returnsVerified).toBe(0);
  });

  it('leaves a stage undecided when a limit left out a stage after it (A-4)', () => {
    // a -> b -> c -> a. With two stages solved, `c` is found but not solved: the way back from
    // `b` may go through it, so `b` is not decided stuck.
    const runtime = worldRuntime({
      a: {
        rows: FLOOR,
        spawns: { start: [1, 4], back: [5, 4] },
        exits: [exit('warp', tileRect(10, 4, 1, 1), 'b', 'in')],
      },
      b: {
        rows: FLOOR,
        spawns: { in: [1, 4] },
        exits: [exit('warp', tileRect(10, 4, 1, 1), 'c', 'in')],
      },
      c: {
        rows: FLOOR,
        spawns: { in: [1, 4] },
        exits: [exit('warp', tileRect(10, 4, 1, 1), 'a', 'back')],
      },
    });
    const cut = solveWorld(runtime, from('a'), { maxStages: 2 });
    expect(cut.complete).toBe(false);
    const [b] = stagesIn(cut, 'b');
    expect(b?.return).toEqual({ status: 'notFound', explored: false });
    expect(cut.stuck).toEqual([b?.id]);
    // A search cut short by the node limit leaves it undecided too. The game starts next to a
    // warp into a room with no way out: the first expansion already goes through.
    const dead = worldRuntime({
      a: {
        rows: FLOOR,
        spawns: { start: [9, 4] },
        exits: [exit('warp', tileRect(10, 4, 1, 1), 'b', 'in')],
      },
      b: { rows: FLOOR, spawns: { in: [1, 4] } },
    });
    const tight = solveWorld(dead, from('a'), { maxNodes: 2 });
    expect(stagesIn(tight, 'b').length).toBeGreaterThan(0);
    for (const stage of stagesIn(tight, 'b')) {
      expect(stage.return).toEqual({ status: 'notFound', explored: false });
    }
    for (const stage of stagesIn(solveWorld(dead, from('a')), 'b')) {
      expect(stage.return).toEqual({ status: 'notFound', explored: true });
    }
    // Solved whole, the way back is found.
    const whole = solveWorld(runtime, from('a'));
    expect(whole.stuck).toEqual([]);
  });

  it('gets back with the return item, and says only the item did', () => {
    const runtime = pack({});
    const report = solveWorld(runtime, from('a'));
    expect(report.complete).toBe(true);
    const b = stagesIn(report, 'b');
    const armed = (stage: StageReport) => stage.inventory.ring === 1 && stage.respawn !== null;
    expect(b.filter(armed)).toHaveLength(1);
    for (const stage of b.filter(armed)) {
      expect(stage.return).toMatchObject({ status: 'verified', usesItem: true });
      expect(endsHome(runtime, stage)).toBe(true);
      // The replay carries the use-item command of the ring (third in the pack's order).
      expect(commandsOf(stage).map(useItemTarget)).toEqual([2]);
    }
    // Jumping over the ring, or over the save point, leaves the party stuck in `b`.
    const unarmed = b.filter((stage) => !armed(stage));
    expect(unarmed.map((stage) => [stage.inventory, stage.respawn?.spawnId])).toEqual([
      [{}, 'save:3'],
      [{ ring: 1 }, undefined],
    ]);
    expect(report.stuck).toEqual(unarmed.map((stage) => stage.id));
    // The item took the party to the save point: a stage of its own, in the first room.
    const back = report.stages.find((stage) => stage.cause === 'item');
    expect(back).toMatchObject({ roomId: 'a', spawnId: 'save:3', return: { status: 'home' } });
    expect(report.stats.returnsVerified).toBe(1);
    expect(report.stats.returnSearches).toBe(0);
    expect(report.stats.replaysVerified).toBe(
      report.stages.length +
        report.stats.returnsVerified +
        report.rooms.flatMap((r) => r.footholds).filter((f) => f.status === 'reached').length,
    );
    expect(placeProblems(runtime, report)).toEqual([]);
  });

  it('does not use the item where the room forbids it', () => {
    const report = solveWorld(pack({ returnBlocked: true }), from('a'));
    expect(report.complete).toBe(true);
    const b = stagesIn(report, 'b');
    expect(b.length).toBeGreaterThan(0);
    expect(report.stuck).toEqual(b.map((stage) => stage.id));
    expect(report.stages.some((stage) => stage.cause === 'item')).toBe(false);
  });

  it('prefers a way back without the item, even a longer one', () => {
    // From `b` the way back goes through `c`: two rooms, where the ring takes one step.
    const runtime = worldRuntime(
      {
        a: {
          rows: FLOOR,
          spawns: { start: [1, 4], 'save:3': [5, 4], back: [8, 4] },
          gimmicks: [ringPickup, savePoint],
          exits: [exit('warp', tileRect(10, 4, 1, 1), 'b', 'in')],
        },
        b: {
          rows: FLOOR,
          spawns: { in: [1, 4] },
          exits: [exit('warp', tileRect(10, 4, 1, 1), 'c', 'in')],
        },
        c: {
          rows: FLOOR,
          spawns: { in: [1, 4] },
          exits: [exit('warp', tileRect(10, 4, 1, 1), 'a', 'back')],
        },
      },
      { items },
    );
    const report = solveWorld(runtime, from('a'));
    expect(report.complete).toBe(true);
    expect(report.stuck).toEqual([]);
    const b = stagesIn(report, 'b');
    expect(b.some((stage) => stage.inventory.ring === 1 && stage.respawn !== null)).toBe(true);
    for (const stage of b) {
      expect(stage.return).toMatchObject({ status: 'verified', usesItem: false });
      expect(stage.return.status === 'verified' && stage.return.route).toHaveLength(3);
      expect(endsHome(runtime, stage)).toBe(true);
      expect(commandsOf(stage)).toEqual([]);
    }
  });

  it('counts coming back at the save point after going down', () => {
    // Behind the warp, a floor of spikes: going down brings the party back to the save point.
    const runtime = worldRuntime(
      {
        a: {
          rows: FLOOR,
          spawns: { start: [1, 4], 'save:3': [5, 4] },
          gimmicks: [savePoint],
          exits: [exit('warp', tileRect(10, 4, 1, 1), 'b', 'in')],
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
    const b = stagesIn(report, 'b');
    const saved = b.filter((stage) => stage.respawn !== null);
    expect(saved).toHaveLength(1);
    for (const stage of saved) {
      expect(stage.return).toMatchObject({ status: 'verified', usesItem: false });
      expect(endsHome(runtime, stage)).toBe(true);
    }
    // Jumping over the save point: going down brings the party back to `b`'s entry.
    expect(report.stuck).toEqual(b.filter((stage) => stage.respawn === null).map((s) => s.id));
    expect(report.stuck).toHaveLength(1);
  });

  it('follows a route through a stage first entered another way', () => {
    // Room `a` has a warp on each side: left into `p`, right into `m`. `p` only leads on into `m`
    // (the same spawn), and only `m` leads back. The way back from `p` goes through `m`, whose
    // stage was entered from `a`: the last part runs from another world of the same stage.
    const runtime = worldRuntime({
      a: {
        rows: FLOOR,
        spawns: { start: [5, 4], back: [5, 4] },
        exits: [
          exit('warp', tileRect(1, 4, 1, 1), 'p', 'in'),
          exit('warp', tileRect(10, 4, 1, 1), 'm', 'in'),
        ],
      },
      p: {
        rows: FLOOR,
        spawns: { in: [1, 4] },
        exits: [exit('warp', tileRect(10, 4, 1, 1), 'm', 'in')],
      },
      m: {
        rows: FLOOR,
        spawns: { in: [1, 4] },
        exits: [exit('warp', tileRect(10, 4, 1, 1), 'a', 'back')],
      },
    });
    const report = solveWorld(runtime, from('a'));
    expect(report.complete).toBe(true);
    expect(report.stuck).toEqual([]);
    const [p] = stagesIn(report, 'p');
    const [m] = stagesIn(report, 'm');
    expect(stagesIn(report, 'm')).toHaveLength(1);
    expect(m?.parent).toBe(0);
    expect(p?.return).toMatchObject({ status: 'verified' });
    const route = p?.return.status === 'verified' ? p.return.route : [];
    expect(route.slice(0, 2)).toEqual([p?.id, m?.id]);
    expect(report.stages.find((stage) => stage.id === route[2])?.roomId).toBe('a');
    expect(endsHome(runtime, p as StageReport)).toBe(true);
    // Not the same world as `m`'s own: `p` took longer to get there.
    const pWay = p?.return.status === 'verified' ? p.return.witness.ticks : 0;
    const mWay = m?.return.status === 'verified' ? m.return.witness.ticks : 0;
    expect(pWay).toBeGreaterThan(mWay);
    // `m`'s stored frames ran again from the other world: no stage was searched again.
    expect(report.stats.returnSearches).toBe(0);
  });

  it('runs the stored use of the item again from another world of the stage', () => {
    // `a` has a warp on each side: left into `p`, right into `m`; `p` leads on into `m` (the
    // same spawn). Only the ring gets out of `m`, and it is not allowed in `p`: the way back
    // from `p` uses the ring in `m`, from a world of `m` that is not the one its stage was
    // solved from (that one came straight from `a`). The game starts with the ring held and the
    // save point in `a` as the respawn point, so the first stage finds both warps.
    const runtime = worldRuntime(
      {
        a: {
          rows: FLOOR,
          spawns: { start: [5, 4], 'save:3': [5, 4] },
          exits: [
            exit('warp', tileRect(1, 4, 1, 1), 'p', 'in'),
            exit('warp', tileRect(10, 4, 1, 1), 'm', 'in'),
          ],
        },
        p: {
          rows: FLOOR,
          spawns: { in: [1, 4] },
          exits: [exit('warp', tileRect(10, 4, 1, 1), 'm', 'in')],
          returnBlocked: true,
        },
        m: { rows: FLOOR, spawns: { in: [1, 4] } },
      },
      { items },
    );
    const start: StartState = {
      ...from('a'),
      progress: {
        activeIndex: 0,
        hp: [],
        inventory: { ring: 1 },
        flags: {},
        visited: {},
        respawn: { roomId: 'a', spawnId: 'save:3' },
      },
    };
    const report = solveWorld(runtime, start);
    expect(report.complete).toBe(true);
    expect(report.stuck).toEqual([]);
    const [p] = stagesIn(report, 'p');
    const [m] = stagesIn(report, 'm');
    expect(stagesIn(report, 'm')).toHaveLength(1);
    expect(m?.parent).toBe(0);
    expect(p?.return).toMatchObject({ status: 'verified', usesItem: true });
    expect(p?.return.status === 'verified' && p.return.route.slice(0, 2)).toEqual([p?.id, m?.id]);
    expect(endsHome(runtime, p as StageReport)).toBe(true);
    expect(commandsOf(p as StageReport).map(useItemTarget)).toEqual([2]);
    expect(report.stats.returnSearches).toBe(0);
  });

  it('searches a stage again when its stored frames do not replay', () => {
    // `m` is a corridor with a rock right in front of its entry and a warp back beyond it. Its
    // stage is solved as entered from `a`, where the game starts next to the warp: the party
    // comes in facing right, and the stored swing does not turn first. From `p` the party comes
    // in facing left, so the stored swing misses: the stage is searched again from that world,
    // and the turn is found.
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
    const runtime = worldRuntime(
      {
        a: {
          rows: FLOOR,
          spawns: { start: [9, 4], back: [5, 4] },
          exits: [
            exit('warp', tileRect(1, 4, 1, 1), 'p', 'in'),
            exit('warp', tileRect(10, 4, 1, 1), 'm', 'in'),
          ],
        },
        p: {
          rows: FLOOR,
          spawns: { in: [10, 4] },
          exits: [exit('warp', tileRect(1, 4, 1, 1), 'm', 'in')],
        },
        m: {
          rows: [
            '############',
            '############',
            '############',
            '#..........#',
            '#..........#',
            '#######....#',
            '############',
          ],
          spawns: { in: [5, 4] },
          gimmicks: [
            {
              objectId: 1,
              type: 'breakable',
              rect: tileRect(6, 3, 1, 2),
              flag: 'obj:m:1',
              requiresAnyTag: ['break:test'],
              sprite: { atlas: 'o', frame: 'rock' },
            },
          ],
          // A way into `p` behind the entry, for a jump to the left: the stage searched again
          // finds it before the rock; only the rock leads back.
          exits: [
            exit('warp', tileRect(9, 5, 1, 1), 'a', 'back'),
            exit('warp', tileRect(3, 4, 1, 1), 'p', 'in'),
          ],
        },
      },
      { base: { walker: fencer } },
    );
    const report = solveWorld(runtime, from('a'));
    expect(report.complete).toBe(true);
    expect(report.stuck).toEqual([]);
    const [p] = stagesIn(report, 'p');
    const m = stagesIn(report, 'm').find((stage) => stage.cause === 'room');
    expect(m?.parent).toBe(0);
    expect(p?.return).toMatchObject({ status: 'verified', usesItem: false });
    expect(p?.return.status === 'verified' && p.return.route.slice(0, 2)).toEqual([p?.id, m?.id]);
    expect(endsHome(runtime, p as StageReport)).toBe(true);
    expect(report.stats.returnSearches).toBe(1);
  });
});
