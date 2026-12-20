import { FX_ONE } from '@retro-action-engine/core';
import type { LoadedAnalysis, LoadedPack } from '@retro-action-engine/pack';
import {
  type PlaceReport,
  type StageReport,
  solveWorld,
  type WorldOptions,
  type WorldReport,
} from '@retro-action-engine/solver';
import { validatePack } from './validate';

/** What `reach` found in one pack directory (ADR-0031). */
export interface ReachResult {
  /** Problems of the pack (as `validate` reports them), then the findings that fail the check. */
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
  /** One line on what was solved, when the solver ran. */
  readonly summary?: string;
  readonly report?: WorldReport;
}

/**
 * The reachability check of a pack directory (ADR-0031, A-4): `validate`, then `solveWorld` from
 * the pack's entry with the settings of `analysis.json`, then the findings against its lists of
 * intended exceptions.
 */
export async function reachPack(
  dir: string,
  options: { readonly now?: () => number } = {},
): Promise<ReachResult> {
  const checked = await validatePack(dir);
  if (checked.errors.length > 0 || checked.pack === undefined) {
    return { errors: checked.errors, warnings: checked.warnings };
  }
  const { runtime, analysis } = checked.pack;
  const feelProfile = analysis?.feelProfile ?? runtime.feelDefault;
  const report = solveWorld(
    runtime,
    { roomId: runtime.entry.roomId, spawnId: runtime.entry.spawnId, seed: 1, feelProfile },
    { ...solverOptions(analysis), ...(options.now === undefined ? {} : { now: options.now }) },
  );
  const found = reachFindings(report, analysis);
  return {
    errors: found.errors,
    warnings: [...checked.warnings, ...found.warnings],
    summary: summaryOf(report, feelProfile),
    report,
  };
}

/** The solver's options from `analysis.json`: the step in px becomes Fx; the rest as written. */
export function solverOptions(analysis: LoadedPack['analysis']): WorldOptions {
  const limits = analysis?.limits ?? {};
  return {
    ...(limits.xStepPx === undefined ? {} : { xQuantum: limits.xStepPx * FX_ONE }),
    ...(limits.maxStages === undefined ? {} : { maxStages: limits.maxStages }),
    ...(limits.maxNodes === undefined ? {} : { maxNodes: limits.maxNodes }),
    ...(limits.maxSteps === undefined ? {} : { maxSteps: limits.maxSteps }),
  };
}

const onRun = (place: PlaceReport, col: number, row: number) =>
  place.row === row && place.colFrom <= col && col <= place.colTo;

const floorOf = (place: PlaceReport) =>
  place.colFrom === place.colTo
    ? `the floor at column ${place.colFrom}, row ${place.row}`
    : `the floor at columns ${place.colFrom}-${place.colTo}, row ${place.row}`;

/** The key state of a stage, short: how it was entered, its items and flags. */
function stageOf(stage: StageReport): string {
  const items = Object.entries(stage.inventory).map(([id, n]) => `${id} x${n}`);
  const flags = Object.entries(stage.flags)
    .filter(([, v]) => v !== false && v !== 0)
    .map(([id, v]) => (v === true ? id : `${id}=${v}`));
  const parts = [`entered at "${stage.spawnId}"`];
  if (items.length > 0) parts.push(`items: ${items.join(', ')}`);
  if (flags.length > 0) parts.push(`flags: ${flags.join(', ')}`);
  if (stage.respawn !== null)
    parts.push(`respawn: ${stage.respawn.roomId}/${stage.respawn.spawnId}`);
  return `stage ${stage.id} (${parts.join('; ')})`;
}

/**
 * The findings of a report against `analysis.json` (ADR-0031). Errors (the owner's call): a room
 * never entered, a foothold never stood on, a stage stuck with everything after it solved; each
 * unless the file lists it. Warnings: stages the limits left undecided, a search cut short, and
 * listed exceptions that the search did not need.
 */
export function reachFindings(
  report: WorldReport,
  analysis: LoadedAnalysis | undefined,
): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const file = analysis?.file ?? 'analysis.json';
  const allow = analysis?.allow ?? {};
  const home = report.start.roomId;

  for (const room of report.rooms) {
    const noEntry = allow.noEntry?.findIndex((entry) => entry.room === room.roomId) ?? -1;
    if (!room.entered) {
      if (noEntry < 0) {
        const proof = room.proofs.noEntry ? ' (proven: no way in)' : '';
        errors.push(`${room.roomId}: never entered${proof}`);
      }
      // Its footholds are all out of reach with it: the room says it once.
      continue;
    }
    if (noEntry >= 0) {
      warnings.push(`${file}#/allow/noEntry/${noEntry}: "${room.roomId}" is entered; not needed`);
    }
    for (const place of room.footholds) {
      if (place.status === 'reached') continue;
      const allowed = allow.unreached?.some(
        (entry) => entry.room === room.roomId && onRun(place, entry.col, entry.row),
      );
      if (allowed === true) continue;
      const proof = place.blocker === undefined ? '' : ` (proven: ${place.blocker.reason})`;
      errors.push(`${room.roomId}: ${floorOf(place)} is not reached${proof}`);
    }
  }

  allow.unreached?.forEach((entry, i) => {
    const room = report.rooms.find((r) => r.roomId === entry.room);
    const place = room?.footholds.find((p) => onRun(p, entry.col, entry.row));
    if (place === undefined) {
      errors.push(
        `${file}#/allow/unreached/${i}: no floor to stand on at (${entry.col}, ${entry.row}) in "${entry.room}"`,
      );
    } else if (place.status === 'reached') {
      warnings.push(`${file}#/allow/unreached/${i}: ${floorOf(place)} is reached; not needed`);
    }
  });

  for (const stage of report.stages) {
    if (stage.return.status !== 'notFound') continue;
    if (allow.stuck?.some((entry) => entry.room === stage.roomId) === true) continue;
    const what = `${stage.roomId}: ${stageOf(stage)} has no way back to "${home}"`;
    if (stage.return.explored) errors.push(what);
    else warnings.push(`${what} within the limits (a stage after it was not solved)`);
  }

  if (!report.complete) {
    warnings.push(
      `the search stopped at its limits (${report.stats.stages} stages solved, at most ${report.limits.maxStages}): places past them are not checked`,
    );
  }
  return { errors, warnings };
}

function summaryOf(report: WorldReport, feelProfile: string): string {
  const rooms = report.rooms.filter((room) => room.entered).length;
  const places = report.rooms.flatMap((room) => room.footholds);
  const reached = places.filter((place) => place.status === 'reached').length;
  const time =
    report.totals.elapsedMs === undefined
      ? ''
      : `, ${(report.totals.elapsedMs / 1000).toFixed(1)} s`;
  return `feel "${feelProfile}": ${rooms}/${report.rooms.length} room(s) entered, ${reached}/${places.length} floor(s) reached, ${report.stats.stages} stage(s), ${report.stuck.length} without a way back${time}`;
}
