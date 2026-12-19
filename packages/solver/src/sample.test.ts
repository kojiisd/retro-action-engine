// The sample pack as it ships, solved from the start of the game (ADR-0029, A-3b): the pickaxe,
// the rock it breaks, the cellar behind the door, the switch that opens the gate, and the warp
// back to the first room. Test files of the solver may load a pack (ADR-0029, the dependency
// rules); the solver itself never does.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FX_ONE, runReplayHeadless } from '@retro-action-engine/core';
import { type FetchLike, loadPack } from '@retro-action-engine/pack';
import { describe, expect, it } from 'vitest';
import { solveWorld, withoutEnemies } from './solve-world';
import { placeProblems } from './test-support';
import type { StageReport, WorldReport } from './types';

const PACK_DIR = fileURLToPath(new URL('../../../packs/sample/', import.meta.url));
const BASE = 'pack:/';

const diskFetch: FetchLike = async (url) => {
  try {
    const text = readFileSync(join(PACK_DIR, url.slice(BASE.length)), 'utf8');
    return { ok: true, status: 200, text: async () => text };
  } catch {
    return { ok: false, status: 404, text: async () => '' };
  }
};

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

describe('solveWorld: the sample pack (ADR-0029, A-3b, A-3c2)', () => {
  it('gets back to the first room with the cellar gate open', async () => {
    const { runtime } = await loadPack(diskFetch, BASE);
    // One tile per horizontal step, and a stage limit: the sample's first room is large, and the
    // novelty order reaches the end of the flow well within it (8 stages when this was written).
    const report = solveWorld(
      runtime,
      { roomId: 'hub', spawnId: 'start', seed: 1, feelProfile: 'retro' },
      { xQuantum: runtime.tileSize * FX_ONE, maxStages: 10 },
    );

    const back = report.stages.find(
      (stage) => stage.roomId === 'hub' && stage.flags['cellar-gate-open'] === true,
    );
    expect(back).toBeDefined();
    const steps = chain(report, back as StageReport);
    expect(steps.map((stage) => stage.roomId)).toContain('cellar');
    // The pickaxe came before the rock, and the rock before the cellar.
    const firstWith = (test: (stage: StageReport) => boolean) => steps.findIndex(test);
    const pickaxe = firstWith((stage) => (stage.inventory.pickaxe ?? 0) > 0);
    const cellar = firstWith((stage) => stage.roomId === 'cellar');
    expect(pickaxe).toBeGreaterThan(0);
    expect(cellar).toBeGreaterThan(pickaxe);

    // The witness, run by core alone on the runtime the solver solved (no enemies), ends in the
    // first room with the gate flag set.
    const solved = withoutEnemies(runtime);
    const end = runReplayHeadless(back?.witness.replay as never, solved).world;
    expect(end.roomId).toBe('hub');
    expect(end.flags['cellar-gate-open']).toBe(true);
    expect(placeProblems(solved, report)).toEqual([]);

    // A-3c2: no stuck stage. Every stage in the cellar gets back to the first room (through the
    // switch and the warp), with a verified replay from the start of the game.
    expect(report.stuck).toEqual([]);
    const below = report.stages.filter((stage) => stage.roomId === 'cellar');
    expect(below.length).toBeGreaterThan(0);
    for (const stage of below) {
      expect(stage.return.status).toBe('verified');
      if (stage.return.status !== 'verified') continue;
      expect(runReplayHeadless(stage.return.witness.replay, solved).world.roomId).toBe('hub');
    }

    // A-3c1: both rooms have a region proof, but no height proof (the first room has enemies,
    // the cellar has water), so the floors not reached stay without a proof.
    expect(Object.fromEntries(report.rooms.map((room) => [room.roomId, room.proofs]))).toEqual({
      cellar: { noEntry: false, region: true, height: false, heightOff: 'media' },
      hub: { noEntry: false, region: true, height: false, heightOff: 'enemies' },
    });
  }, 120_000);
});
