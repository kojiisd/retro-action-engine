import {
  activeCharacter,
  type CharacterDef,
  type CollisionGrid,
  hashWorld,
  type PackRuntime,
  Recorder,
  type ReplayFile,
  runReplayHeadless,
  type StartState,
  type World,
} from '@retro-action-engine/core';
import { type FootholdIndex, standingOn } from './footholds';
import { commandOf, heldOf } from './macros';
import type { Foothold } from './types';

/** Thrown when a path the search found does not replay: a solver bug, never a report entry. */
export class WitnessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WitnessError';
  }
}

/**
 * Turns stored frames (held masks, with a command above them: `frameOf`) into a replay, with
 * press and release edges as a device would produce.
 */
export function replayFromHelds(
  runtime: PackRuntime,
  start: StartState,
  helds: readonly number[],
): ReplayFile {
  const recorder = new Recorder();
  let previous = 0;
  for (const frame of helds) {
    const held = heldOf(frame);
    const command = commandOf(frame);
    const edges = { held, pressed: held & ~previous, released: previous & ~held };
    recorder.push(command === 0 ? edges : { ...edges, command });
    previous = held;
  }
  return recorder.toFile(runtime, start);
}

/**
 * The soundness gate (ADR-0015): replays the inputs from the start with `runReplayHeadless` and
 * checks that the run ends standing on the foothold, in exactly the state the search saw.
 * Nothing is reported as reached without passing here.
 */
export function verifyWitness(
  runtime: PackRuntime,
  grid: CollisionGrid,
  footholds: FootholdIndex,
  character: CharacterDef,
  replay: ReplayFile,
  foothold: number,
  expected: World,
): void {
  const result = runReplayHeadless(replay, runtime);
  if (!standingOn(grid, footholds, result.world, character).includes(foothold)) {
    throw new WitnessError(
      `the replay does not end on foothold ${footholds.all[foothold]?.id ?? foothold}`,
    );
  }
  const [hi, lo] = result.hash;
  const [expectedHi, expectedLo] = hashWorld(expected);
  if (hi !== expectedHi || lo !== expectedLo) {
    throw new WitnessError('the replay ends in a different state than the search reached');
  }
}

/**
 * The soundness gate over the whole game (ADR-0029): replays the inputs from the start of the
 * game and checks that the run ends in exactly the state the search saw and, given a run of
 * merged footholds, standing on it. Returns the replay.
 */
export function verifyFromStart(
  runtime: PackRuntime,
  start: StartState,
  helds: readonly number[],
  expected: World,
  standing?: {
    readonly grid: CollisionGrid;
    readonly index: FootholdIndex;
    readonly runs: readonly Foothold[];
    readonly runOf: readonly number[];
    readonly run: number;
  },
): ReplayFile {
  const replay = replayFromHelds(runtime, start, helds);
  const result = runReplayHeadless(replay, runtime);
  const [hi, lo] = result.hash;
  const [expectedHi, expectedLo] = hashWorld(expected);
  if (hi !== expectedHi || lo !== expectedLo) {
    throw new WitnessError('the replay ends in a different state than the search reached');
  }
  if (standing !== undefined) {
    const { grid, index, runOf, run } = standing;
    const on = standingOn(grid, index, result.world, activeCharacter(result.world, runtime));
    if (!on.some((foothold) => runOf[foothold] === run)) {
      throw new WitnessError(`the replay does not end on foothold ${standing.runs[run]?.id}`);
    }
  }
  return replay;
}
