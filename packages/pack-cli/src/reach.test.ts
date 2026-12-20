import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { LoadedAnalysis } from '@retro-action-engine/pack';
import type { PlaceReport, StageReport, WorldReport } from '@retro-action-engine/solver';
import { afterEach, describe, expect, it } from 'vitest';
import { reachFindings, reachPack, solverOptions } from './reach';

const SAMPLE = fileURLToPath(new URL('../../../packs/sample/', import.meta.url));

const place = (
  row: number,
  colFrom: number,
  colTo: number,
  status: PlaceReport['status'],
  blocker?: PlaceReport['blocker'],
): PlaceReport => ({
  id: `r${row}c${colFrom}-${colTo}`,
  characterIds: ['a'],
  row,
  colFrom,
  colTo,
  topPx: row * 16,
  status,
  ...(blocker === undefined ? {} : { blocker }),
});

const proofs = (noEntry = false) =>
  ({ noEntry, region: false, height: false }) as unknown as WorldReport['rooms'][number]['proofs'];

const stage = (id: number, roomId: string, ret: StageReport['return']): StageReport =>
  ({
    id,
    parent: 0,
    cause: 'room',
    roomId,
    spawnId: 'in',
    activeCharacter: 'a',
    flags: { opened: true, closed: false },
    inventory: { key: 1 },
    respawn: null,
    complete: true,
    nodes: 1,
    return: ret,
  }) as unknown as StageReport;

/** A report with the fields the findings read; the rest is left out. */
function report(changes: Partial<WorldReport> = {}): WorldReport {
  return {
    start: { roomId: 'home', spawnId: 'start', feelProfile: 'f' },
    complete: true,
    rooms: [
      { roomId: 'home', entered: true, footholds: [place(9, 0, 9, 'reached')], proofs: proofs() },
      {
        roomId: 'side',
        entered: true,
        footholds: [
          place(9, 0, 9, 'reached'),
          place(4, 2, 4, 'unreached', {
            certainty: 'proven',
            reason: 'tooHigh',
            riseNeeded: 60,
            riseBound: 38,
          }),
          place(6, 7, 7, 'unreached'),
        ],
        proofs: proofs(),
      },
      {
        roomId: 'shut',
        entered: false,
        footholds: [place(9, 0, 9, 'unreached')],
        proofs: proofs(true),
      },
    ],
    stages: [stage(0, 'home', { status: 'home' })],
    stuck: [],
    limits: { maxStages: 10 },
    stats: { stages: 1 },
    totals: { steps: 1 },
    ...changes,
  } as unknown as WorldReport;
}

const analysis = (allow: LoadedAnalysis['allow']): LoadedAnalysis => ({
  file: 'data/analysis.json',
  allow,
});

describe('reachFindings (ADR-0031)', () => {
  it('fails on a room never entered and on floors never stood on, with their proofs', () => {
    const { errors, warnings } = reachFindings(report(), undefined);
    expect(errors).toEqual([
      'side: the floor at columns 2-4, row 4 is not reached (proven: tooHigh)',
      'side: the floor at column 7, row 6 is not reached',
      'shut: never entered (proven: no way in)',
    ]);
    expect(warnings).toEqual([]);
  });

  it('passes what the allowlist names, by room or by one tile of the floor', () => {
    const { errors, warnings } = reachFindings(
      report(),
      analysis({
        unreached: [
          { room: 'side', col: 3, row: 4, note: 'decoration' },
          { room: 'side', col: 7, row: 6, note: 'decoration' },
        ],
        noEntry: [{ room: 'shut', note: 'not built yet' }],
      }),
    );
    expect(errors).toEqual([]);
    expect(warnings).toEqual([]);
  });

  it('fails on an allowlist entry that names no floor, and warns on ones not needed', () => {
    const { errors, warnings } = reachFindings(
      report(),
      analysis({
        unreached: [
          { room: 'side', col: 5, row: 4, note: 'next to the floor' },
          { room: 'side', col: 1, row: 9, note: 'reached' },
          { room: 'side', col: 3, row: 4, note: 'decoration' },
          { room: 'side', col: 7, row: 6, note: 'decoration' },
        ],
        noEntry: [
          { room: 'home', note: 'wrong' },
          { room: 'shut', note: 'not built yet' },
        ],
      }),
    );
    expect(errors).toEqual([
      'data/analysis.json#/allow/unreached/0: no floor to stand on at (5, 4) in "side"',
    ]);
    expect(warnings).toEqual([
      'data/analysis.json#/allow/noEntry/0: "home" is entered; not needed',
      'data/analysis.json#/allow/unreached/1: the floor at columns 0-9, row 9 is reached; not needed',
    ]);
  });

  it('fails on a decided stuck stage and only warns on an undecided one or a cut search', () => {
    const stuck = report({
      complete: false,
      stages: [
        stage(0, 'home', { status: 'home' }),
        stage(1, 'side', { status: 'notFound', explored: true }),
        stage(2, 'side', { status: 'notFound', explored: false }),
      ],
      stuck: [1, 2],
    });
    const allow = analysis({
      unreached: [
        { room: 'side', col: 3, row: 4, note: 'decoration' },
        { room: 'side', col: 7, row: 6, note: 'decoration' },
      ],
      noEntry: [{ room: 'shut', note: 'not built yet' }],
    });
    const { errors, warnings } = reachFindings(stuck, allow);
    expect(errors).toEqual([
      'side: stage 1 (entered at "in"; items: key x1; flags: opened) has no way back to "home"',
    ]);
    expect(warnings).toEqual([
      'side: stage 2 (entered at "in"; items: key x1; flags: opened) has no way back to "home" within the limits (a stage after it was not solved)',
      'the search stopped at its limits (1 stages solved, at most 10): places past them are not checked',
    ]);
    const allowed = reachFindings(
      stuck,
      analysis({ ...allow.allow, stuck: [{ room: 'side', note: 'a one-way drop by design' }] }),
    );
    expect(allowed.errors).toEqual([]);
  });
});

describe('solverOptions', () => {
  it('turns the step into Fx and passes the limits through', () => {
    expect(solverOptions(undefined)).toEqual({});
    expect(
      solverOptions({
        file: 'a.json',
        limits: { xStepPx: 16, maxStages: 10, maxNodes: 5, maxSteps: 7 },
      }),
    ).toEqual({ xQuantum: 16 * 256, maxStages: 10, maxNodes: 5, maxSteps: 7 });
  });
});

describe('reachPack', () => {
  const copies: string[] = [];
  afterEach(async () => {
    for (const dir of copies.splice(0)) await rm(dir, { recursive: true, force: true });
  });

  it('stops at the problems of the pack before solving', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pack-cli-'));
    copies.push(dir);
    await cp(SAMPLE, dir, { recursive: true });
    const path = join(dir, 'data/analysis.json');
    const json = JSON.parse(await readFile(path, 'utf8'));
    json.feelProfile = 'nope';
    json.allow.unreached[0].note = '';
    await writeFile(path, JSON.stringify(json));
    const result = await reachPack(dir);
    expect(result.errors).toEqual([
      'data/analysis.json#/allow/unreached/0/note: Too small: expected string to have >=1 characters',
    ]);
    expect(result.report).toBeUndefined();
  });
});
