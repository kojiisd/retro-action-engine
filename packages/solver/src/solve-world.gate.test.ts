// Every witness of `solveWorld` goes through the gate (ADR-0029): counted with a spy on it.
import { describe, expect, it, vi } from 'vitest';
import { solveWorld } from './solve-world';
import { tileRect, worldRuntime } from './test-support';
import * as witness from './witness';

vi.mock('./witness', async (original) => {
  const actual = await original<typeof import('./witness')>();
  return { ...actual, verifyFromStart: vi.fn(actual.verifyFromStart) };
});

const FLOOR = [
  '............',
  '............',
  '............',
  '......===...',
  '............',
  '############',
];

describe('solveWorld: the gate is not skipped', () => {
  it('checks every stage and every reached foothold', () => {
    const pack = worldRuntime({
      a: {
        rows: FLOOR,
        spawns: { start: [1, 4] },
        exits: [
          {
            kind: 'warp',
            rect: tileRect(11, 4, 1, 1),
            toRoomId: 'b',
            spawnId: 'in',
            effect: 'cut',
          },
        ],
      },
      b: { rows: FLOOR, spawns: { in: [1, 4] } },
    });
    const report = solveWorld(pack, {
      roomId: 'a',
      spawnId: 'start',
      seed: 1,
      feelProfile: 'retro',
    });
    const reached = report.rooms.flatMap((r) => r.footholds).filter((f) => f.status === 'reached');
    expect(report.stages.length).toBe(2);
    expect(reached.length).toBeGreaterThan(2);
    expect(vi.mocked(witness.verifyFromStart)).toHaveBeenCalledTimes(
      report.stages.length + reached.length,
    );
  });
});
