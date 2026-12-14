import {
  actionMask,
  type CharacterDef,
  CONTACT_HEAD,
  createWorld,
  FX_ONE,
  type Fx,
  type InputFrame,
  type PackRuntime,
  type RoomData,
  resolveFeel,
  step,
} from '@retro-action-engine/core';

/** How high and for how long a full-hold jump rises in open space. */
export interface Rise {
  /** Highest point above the take-off height, in Fx. Infinity when nothing stops the rise. */
  readonly height: Fx;
  /** Ticks from the jump press until the body stops rising. */
  readonly ticks: number;
}

const PROBE = '__solver_probe';
const MAX_PROBE_ROWS = 4096;

/** A room with a floor and nothing else, tall enough for the given number of rows. */
function openRoom(runtime: PackRuntime, character: CharacterDef, rows: number): RoomData {
  const widthPx = Math.ceil(character.collider.w / FX_ONE);
  const widthTiles = Math.ceil(widthPx / runtime.tileSize) + 2;
  const collision = new Uint16Array(widthTiles * rows);
  collision.fill(1, widthTiles * (rows - 1));
  const centerPx = Math.floor((widthTiles * runtime.tileSize) / 2);
  return {
    id: PROBE,
    widthTiles,
    heightTiles: rows,
    collision,
    tileClasses: [
      { id: 0, solid: 'none' },
      { id: 1, solid: 'full' },
    ],
    spawns: { s: { x: centerPx * FX_ONE, y: (rows - 1) * runtime.tileSize * FX_ONE } },
  };
}

/** One jump in an empty room: the rise above the take-off height and how long it took. */
interface ProbeResult {
  readonly height: Fx;
  readonly ticks: number;
}

/**
 * Runs one jump with the real simulation in an empty room and returns how far the feet rose.
 * `hold` is the number of ticks the button stays down, counted from the take-off tick; 0 means
 * the jump starts with the button already up (as a buffered press does). The run ends when the
 * body stops rising. A rise that nothing stops gives an infinite height.
 */
function probeJump(
  runtime: PackRuntime,
  character: CharacterDef,
  feelProfileId: string,
  hold: number,
): ProbeResult {
  const jump = actionMask('jump');
  for (let rows = 64; rows <= MAX_PROBE_ROWS; rows *= 2) {
    const probeRuntime: PackRuntime = {
      ...runtime,
      rooms: { [PROBE]: openRoom(runtime, character, rows) },
      characters: { ...runtime.characters, [character.id]: character },
    };
    const world = createWorld(probeRuntime, {
      roomId: PROBE,
      spawnId: 's',
      party: [character.id],
      seed: 1,
      feelProfile: feelProfileId,
    });
    const s = world.entities;
    const startY = s.y[0] as number;
    const limit = rows * runtime.tileSize * FX_ONE;
    let minY = startY;
    let ticks = 0;
    let hitCeiling = false;
    // The body rises while vy < 0. A profile without gravity never stops: bail out by height.
    for (;;) {
      const held = ticks < hold ? jump : 0;
      const frame: InputFrame = { held, pressed: ticks === 0 ? jump : 0, released: 0 };
      step(world, frame, probeRuntime);
      ticks++;
      const y = s.y[0] as number;
      minY = Math.min(minY, y);
      if (((s.contact[0] as number) & CONTACT_HEAD) !== 0 || startY - y >= limit) {
        hitCeiling = true;
        break;
      }
      if ((s.vy[0] as number) >= 0) {
        break;
      }
    }
    if (!hitCeiling) {
      return { height: startY - minY, ticks };
    }
  }
  return { height: Number.POSITIVE_INFINITY, ticks: MAX_PROBE_ROWS };
}

/**
 * Measures a full-hold jump by running the real simulation in an empty room, so the result
 * follows whatever the controller does (apex gravity, clamps) without a second physics model.
 * This is what the jump macros use; it is not an upper bound (see `measureRiseBound`).
 */
export function measureRise(
  runtime: PackRuntime,
  character: CharacterDef,
  feelProfileId: string,
): Rise {
  return probeJump(runtime, character, feelProfileId, Number.POSITIVE_INFINITY);
}

/**
 * An upper bound of the rise (ADR-0015, "上昇量の上限"): between two moments of standing, no
 * input sequence lifts the feet of this character higher than this above where they last stood.
 * Infinity when no bound can be given.
 *
 * Why it holds, for one character alone in a room of static tiles:
 * 1. Without a jump the body never moves up: gravity only adds to vy, and the fall speed clamp
 *    is not negative. This needs the four checks below; otherwise the answer is Infinity.
 * 2. A jump needs to stand first, or to have stood within the coyote window. In that window the
 *    body has only fallen (1), so the jump starts at or below where the feet last stood.
 * 3. After the take-off tick the vertical speed depends on the inputs in one way only: the tick
 *    on which the jump is cut (the first tick with the button up, not before minJumpTicks), and
 *    a jump is cut at most once. Steering changes vx only.
 * 4. So the highest rise in open air is the largest over all cut ticks, and every one of them is
 *    run here with the real `step`. The full hold is not always the highest: with a weaker
 *    gravity near the apex, a cut can slow the body into that range a tick earlier.
 * 5. Tiles only take height away: a ceiling stops the rise and sets vy to 0, after which (1)
 *    applies again; walls change vx only.
 */
export function measureRiseBound(
  runtime: PackRuntime,
  character: CharacterDef,
  feelProfileId: string,
): Fx {
  return measureHighestJump(runtime, character, feelProfileId).height;
}

/** The highest jump in open air, and the hold that gives it. */
export interface HighestJump {
  /** The rise bound (`measureRiseBound`), in Fx. Infinity when there is none. */
  readonly height: Fx;
  /**
   * Ticks the button stays down, from the take-off tick, for that height. 0 means the jump
   * starts with the button already up (a buffered press), which a jump from the ground cannot
   * do. The full hold is given as the length of the full-hold rise. Undefined with no bound.
   */
  readonly hold?: number;
}

/**
 * `measureRiseBound`, together with the hold that reaches it. Ties go to the full hold, then
 * to the shorter hold.
 */
export function measureHighestJump(
  runtime: PackRuntime,
  character: CharacterDef,
  feelProfileId: string,
): HighestJump {
  const profile = runtime.feel[feelProfileId];
  if (profile === undefined) {
    throw new RangeError(`feel profile "${feelProfileId}" is not defined`);
  }
  const feel = resolveFeel(profile, character.feelOverrides);
  // Step 1 of the argument: gravity is never negative at any speed, and neither is the clamp.
  // A measured jump cannot stand in for these checks: when the jump itself does not go up, it
  // ends at once, although the standing body would drift up on its own.
  if (
    feel.gravity < 0 ||
    feel.fallGravityScale < 0 ||
    feel.apexGravityScale < 0 ||
    feel.maxFallSpeed < 0
  ) {
    return { height: Number.POSITIVE_INFINITY };
  }
  const full = probeJump(runtime, character, feelProfileId, Number.POSITIVE_INFINITY);
  if (full.height === Number.POSITIVE_INFINITY) {
    return { height: full.height };
  }
  let bound = full.height;
  let best = full.ticks;
  // A cut needs vy < 0, so no cut tick lies beyond the end of the full-hold rise.
  for (let hold = 0; hold <= full.ticks; hold++) {
    const height = probeJump(runtime, character, feelProfileId, hold).height;
    if (height === Number.POSITIVE_INFINITY) {
      return { height };
    }
    if (height > bound) {
      bound = height;
      best = hold;
    }
  }
  return { height: bound, hold: best };
}

/** The probe room with a ladder in every column above the floor (rows 1 to rows - 2). */
function ladderRoom(runtime: PackRuntime, character: CharacterDef, rows: number): RoomData {
  const room = openRoom(runtime, character, rows);
  const collision = new Uint16Array(room.collision);
  collision.fill(2, room.widthTiles, room.widthTiles * (rows - 1));
  return {
    ...room,
    collision,
    tileClasses: [...room.tileClasses, { id: 2, solid: 'none', ladder: true }],
  };
}

/**
 * One hop off a ladder (ADR-0019) in the ladder probe room: hold `up` for one tick to grab it,
 * then let go with a jump, the button held for `hold` ticks counted from the hop. Returns how
 * far the feet rose above where they were when the hop started, and the ticks until the body
 * stopped rising. `up` stays up after the grab, so the body does not grab again.
 */
function probeHop(
  runtime: PackRuntime,
  character: CharacterDef,
  feelProfileId: string,
  hold: number,
): ProbeResult {
  const jump = actionMask('jump');
  const up = actionMask('up');
  for (let rows = 64; rows <= MAX_PROBE_ROWS; rows *= 2) {
    const probeRuntime: PackRuntime = {
      ...runtime,
      rooms: { [PROBE]: ladderRoom(runtime, character, rows) },
      characters: { ...runtime.characters, [character.id]: character },
    };
    const world = createWorld(probeRuntime, {
      roomId: PROBE,
      spawnId: 's',
      party: [character.id],
      seed: 1,
      feelProfile: feelProfileId,
    });
    const s = world.entities;
    step(world, { held: up, pressed: up, released: 0 }, probeRuntime);
    if (!world.controller.climbing) {
      throw new Error('ladder probe: the body did not grab the ladder');
    }
    const startY = s.y[0] as number;
    const limit = rows * runtime.tileSize * FX_ONE;
    let minY = startY;
    let ticks = 0;
    let hitCeiling = false;
    for (;;) {
      const held = ticks < hold ? jump : 0;
      const frame: InputFrame = {
        held,
        pressed: ticks === 0 ? jump : 0,
        released: ticks === 0 ? up : 0,
      };
      step(world, frame, probeRuntime);
      ticks++;
      const y = s.y[0] as number;
      minY = Math.min(minY, y);
      if (((s.contact[0] as number) & CONTACT_HEAD) !== 0 || startY - y >= limit) {
        hitCeiling = true;
        break;
      }
      if ((s.vy[0] as number) >= 0) {
        break;
      }
    }
    if (!hitCeiling) {
      return { height: startY - minY, ticks };
    }
  }
  return { height: Number.POSITIVE_INFINITY, ticks: MAX_PROBE_ROWS };
}

/**
 * An upper bound of the rise of a hop off a ladder (ADR-0029, A-3c1, "はしご"): from where the
 * feet were when the hop started to the highest point before the body comes down or holds on
 * again. Undefined when the character cannot hold a ladder (no climbing speed); Infinity when
 * no bound can be given.
 *
 * Why it holds: the hop sets vy to `-climbJumpVelocity` whatever it was, starts a jump that can
 * no longer be repeated before landing (`jumpedSinceGrounded`), and from then on the body moves
 * as after any jump (`measureRiseBound`, 1 and 3 to 5): only the tick of the cut matters, and
 * every cut tick is run here with the real `step`. Holding on again is the ladder rule of the
 * proof, not part of the hop.
 *
 * A climbing speed of a tile per tick or more gives Infinity: the proof needs the feet to stop
 * at the top of the ladder, and a step that long could pass the top rung in one tick.
 */
export function measureHopBound(
  runtime: PackRuntime,
  character: CharacterDef,
  feelProfileId: string,
): Fx | undefined {
  const profile = runtime.feel[feelProfileId];
  if (profile === undefined) {
    throw new RangeError(`feel profile "${feelProfileId}" is not defined`);
  }
  const feel = resolveFeel(profile, character.feelOverrides);
  const climbSpeed = feel.climbSpeed ?? 0;
  if (climbSpeed <= 0) {
    return undefined;
  }
  if (
    climbSpeed >= runtime.tileSize * FX_ONE ||
    feel.gravity < 0 ||
    feel.fallGravityScale < 0 ||
    feel.apexGravityScale < 0 ||
    feel.maxFallSpeed < 0
  ) {
    return Number.POSITIVE_INFINITY;
  }
  const full = probeHop(runtime, character, feelProfileId, Number.POSITIVE_INFINITY);
  let bound = full.height;
  for (let hold = 0; bound !== Number.POSITIVE_INFINITY && hold <= full.ticks; hold++) {
    bound = Math.max(bound, probeHop(runtime, character, feelProfileId, hold).height);
  }
  return bound;
}
