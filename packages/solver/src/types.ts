import type { Fx, ReplayFile } from '@retro-action-engine/core';

/** Analysis knobs (ADR-0015). Defaults are derived from the pack data. */
export interface SolverOptions {
  /** Positions closer than this share a search node. Default: tileSize / 8, at least 1 px. */
  readonly xQuantum?: Fx;
  /** Velocities closer than this share a search node. Default: half the active runSpeed. */
  readonly vQuantum?: Fx;
  /** How many jump hold lengths to try when the profile has a variable jump. Default 4. */
  readonly jumpHoldSamples?: number;
  /** A macro that has not landed after this many ticks is dropped. Default 600. */
  readonly maxMacroTicks?: number;
  /** Search node limit per exploration. Default 20,000. */
  readonly maxNodes?: number;
  /** Total `step` calls allowed for one `solveRoom`. Default 50,000,000. */
  readonly maxSteps?: number;
  /** Clock for `stats.elapsedMs` (for example `performance.now`). Without it no time is reported. */
  readonly now?: () => number;
}

export type MacroKind =
  | 'walk'
  | 'stop'
  | 'jump'
  | 'walkOffFall'
  | 'walkOffJump'
  | 'drop'
  | 'switch'
  | 'up'
  | 'swing'
  | 'grab'
  | 'climb'
  | 'letGo'
  | 'useItem';

/**
 * A run of adjacent tiles to stand on. Columns are inclusive. For one character, the tiles it
 * can stand on; for a party, the runs of its members merged where they overlap.
 */
export interface Foothold {
  readonly id: string;
  /** Who can stand on (some of) it, in party order. */
  readonly characterIds: readonly string[];
  readonly row: number;
  readonly colFrom: number;
  readonly colTo: number;
  /** Top edge in px (y grows downward). */
  readonly topPx: number;
}

/** A replay that was run from the start state and checked (ADR-0015, the soundness gate). */
export interface Witness {
  readonly replay: ReplayFile;
  readonly ticks: number;
  readonly macros: number;
}

/**
 * Why a foothold cannot be reached, with a proof: true for every input sequence, not only for
 * the macros the search tries (ADR-0015).
 */
export type ProvenBlocker =
  /** The box can never be in the cells above the foothold: walls separate it from the start. */
  | { readonly certainty: 'proven'; readonly reason: 'enclosed' }
  /**
   * `solveWorld` only (ADR-0029, A-3c1): the party can never be in the foothold's room. No exit
   * leads there, even with every requirement ignored, and the game does not start or come back
   * there.
   */
  | { readonly certainty: 'proven'; readonly reason: 'noEntry' }
  /**
   * Above every level the feet can stand on. `riseNeeded` is the rise it would take from the
   * highest of those levels; `riseBound` is the most any input sequence gives (both Fx).
   */
  | {
      readonly certainty: 'proven';
      readonly reason: 'tooHigh';
      readonly riseNeeded: Fx;
      readonly riseBound: Fx;
    };

/**
 * A hint at why the search did not reach a foothold (ADR-0015, "到達できない理由の推定"). Not a
 * claim that it cannot be reached: a different type from `ProvenBlocker`, told apart by
 * `certainty`, even where the reason has the same name.
 */
export type EstimatedBlocker =
  /** The search was cut short by a limit before it got there. */
  | { readonly certainty: 'estimated'; readonly reason: 'budget' }
  /** With this ability tag added (to every member), the search gets there. */
  | { readonly certainty: 'estimated'; readonly reason: 'needsTag'; readonly tag: string }
  /**
   * Every reached foothold is lower, and the smallest rise from them (`riseNeeded`) is more
   * than a full-hold jump in open air (`rise`, measured; both Fx). Not proven: some other
   * input sequence may rise higher (see `riseBound`).
   */
  | {
      readonly certainty: 'estimated';
      readonly reason: 'tooHigh';
      readonly riseNeeded: Fx;
      readonly rise: Fx;
    }
  /** A reached foothold is high enough, but the search found no way across. */
  | { readonly certainty: 'estimated'; readonly reason: 'tooFar' }
  /** None of the above. */
  | { readonly certainty: 'estimated'; readonly reason: 'unknown' };

/** Why an unreached foothold was not reached: a proof, or else an estimate. */
export type Blocker = ProvenBlocker | EstimatedBlocker;

/**
 * Whether the character can get back to the start foothold from a reached foothold (ADR-0015,
 * "戻れない領域"). The three cases claim different things:
 * - `verified`: a replay from the start goes to this foothold (the first state the search found
 *   on it) and back to the start foothold. It was run and checked. Other states on the foothold
 *   may still be stuck.
 * - `provenNo`: no state standing on this foothold can get back, whatever the inputs: the start
 *   foothold is above every level the feet can stand on from here.
 * - `notFound`: no way back was found from the first state the search found on it, within the
 *   macros and limits. One may exist.
 */
export type ReturnReport =
  | { readonly status: 'verified'; readonly witness: Witness }
  | { readonly status: 'provenNo'; readonly riseNeeded: Fx; readonly riseBound: Fx }
  | { readonly status: 'notFound' };

export interface FootholdReport extends Foothold {
  /** `unreached` means "no path found"; it is impossible only when `blocker` is proven. */
  readonly status: 'reached' | 'unreached';
  /** Reached only: a verified replay from the start state that ends standing on the foothold. */
  readonly witness?: Witness;
  /** Reached only: the way back to the start foothold. */
  readonly return?: ReturnReport;
  /**
   * Unreached only: why. A proven blocker when there is one (it cannot be reached at all),
   * otherwise an estimate (why the search did not get there).
   */
  readonly blocker?: Blocker;
}

/**
 * Who the analysis is for (ADR-0015): one character alone, or the whole party with switching.
 * A party scope is only reported when switching exists (two or more members, `mode: 'anywhere'`).
 */
export type Scope =
  | { readonly kind: 'character'; readonly characterId: string }
  | { readonly kind: 'party'; readonly members: readonly string[] };

export interface SolveStats {
  /** Search nodes: distinct landing states after quantization. */
  readonly nodes: number;
  readonly edges: number;
  /** Macros simulated. */
  readonly macros: number;
  /** `step` calls made by the search (witness replays are not counted). */
  readonly steps: number;
  /** Macros dropped because they did not land within `maxMacroTicks`. */
  readonly timeouts: number;
  /** Witness replays run through `runReplayHeadless` and checked. */
  readonly replaysVerified: number;
  /** Searches for a way back to the start foothold (one per foothold that needed one). */
  readonly returnSearches: number;
  /** Searches with a hypothetical ability tag, for the `needsTag` estimate. */
  readonly tagSearches: number;
}

export interface ScopeReport {
  readonly scope: Scope;
  /** False when a limit cut the analysis short: unreached footholds may be reachable. */
  readonly complete: boolean;
  /** Where the character first stands: under the spawn, or where it lands from it. */
  readonly startFootholds: readonly string[];
  /**
   * Upper bound of the rise between two moments of standing, for any inputs (Fx). null when no
   * bound could be given; then nothing is reported as too high and `provenNo` is never used.
   */
  readonly riseBound: Fx | null;
  /**
   * Which proofs this scope could use (ADR-0015, "パーティでの証明"). Without `region` nothing
   * is proven at all; without `height` nothing is proven too high or impossible to return from.
   */
  readonly proofs: { readonly region: boolean; readonly height: boolean };
  readonly footholds: readonly FootholdReport[];
  /** Transitions seen between footholds, with the kinds of macro that made them. */
  readonly edges: ReadonlyArray<{
    readonly from: string;
    readonly to: string;
    readonly kinds: readonly MacroKind[];
  }>;
  readonly stats: SolveStats;
}

export interface SolveReport {
  readonly roomId: string;
  readonly feelProfile: string;
  readonly complete: boolean;
  readonly scopes: readonly ScopeReport[];
  readonly limits: {
    readonly xQuantum: Fx;
    readonly jumpHoldSamples: number;
    readonly maxMacroTicks: number;
    readonly maxNodes: number;
    readonly maxSteps: number;
  };
  readonly totals: { readonly steps: number; readonly elapsedMs?: number };
}

/** Options of `solveWorld` (ADR-0029): those of `solveRoom`, and the stage limit. */
export interface WorldOptions extends SolverOptions {
  /** Stages solved at most; past it the report is not complete. Default 256. */
  readonly maxStages?: number;
}

/** A foothold of a room over the whole game (ADR-0029). */
export interface PlaceReport extends Foothold {
  /** `unreached` means "no path found"; it is impossible only when `blocker` is there. */
  readonly status: 'reached' | 'unreached';
  /** Reached only: a verified replay from the start of the game that ends standing on it. */
  readonly witness?: Witness;
  /**
   * Unreached only, and only with a proof (ADR-0029, A-3c1): why no input sequence from the
   * start of the game gets there, in the game with its enemies as well as without them.
   */
  readonly blocker?: ProvenBlocker;
}

/**
 * Which proofs `solveWorld` could give in a room (ADR-0029, A-3c1). `noEntry`: the room can
 * never be entered (every foothold is proven unreachable). Otherwise `region` and `height` tell
 * which of the two proofs hold, and `regionOff` and `heightOff` why one does not:
 * - `colliders`: the members' boxes differ.
 * - `entryBlocked`: a box at one of the room's entries overlaps a wall or a gimmick.
 * - `noRegion`: no region proof, so no height proof either.
 * - `enemies`: enemies are placed in the room; their knockback lifts the body (owner's call).
 * - `media`: the room has medium tiles.
 * - `edgeEntry`: an `edge` exit leads into the room; the body keeps its speed through it.
 * - `rules`: no rise bound (feel or ladder values), or party rules the proof does not cover.
 */
export interface RoomProofs {
  readonly noEntry: boolean;
  readonly region: boolean;
  readonly height: boolean;
  readonly regionOff?: 'colliders' | 'entryBlocked';
  readonly heightOff?: 'noRegion' | 'enemies' | 'media' | 'edgeEntry' | 'rules';
}

/** One room over the whole game (ADR-0029). */
export interface RoomReach {
  readonly roomId: string;
  /** Some stage was in the room. */
  readonly entered: boolean;
  /** Terrain footholds (gimmick walls left out), merged for the party, as in `solveRoom`. */
  readonly footholds: readonly PlaceReport[];
  /** The proofs of the room (A-3c1). */
  readonly proofs: RoomProofs;
}

/**
 * Whether the party gets back from a stage to the room the game starts in (A-3c2, ADR-0029):
 * - `home`: the stage is in that room.
 * - `verified`: a replay from the start of the game through the stage's first landing ends in
 *   that room, checked with `runReplayHeadless`. `route` is the chain of stages it goes through
 *   (this one first); `usesItem`: only the return item (ADR-0030) found a way back.
 * - `notFound`: no way back within the macros and limits (a stuck stage, as far as the search
 *   knows: not a proof). `explored` tells a decided one from one the limits left undecided.
 */
export type StageReturn =
  | { readonly status: 'home' }
  | {
      readonly status: 'verified';
      readonly route: readonly number[];
      readonly usesItem: boolean;
      readonly witness: Witness;
    }
  | {
      readonly status: 'notFound';
      /**
       * True when every stage reachable from this one was solved to the end within the limits
       * and none leads to the home room (A-4): stuck as far as the macros go. False when a limit
       * left a stage out, so a way back may be there (undecided).
       */
      readonly explored: boolean;
    };

/**
 * A stage (ADR-0029): the party in a room with some key state, solved from the exact world of
 * its first landing. `start` is the start of the game; `room` began in another room through an
 * exit or a respawn; `state` began in the same room when the flags, items or respawn point
 * changed; `item` began where the return item (ADR-0030) took the party (A-3c2).
 */
export interface StageReport {
  readonly id: number;
  /** The stage it was found from; -1 for the start. */
  readonly parent: number;
  readonly cause: 'start' | 'room' | 'state' | 'item';
  readonly roomId: string;
  /** The spawn the room was entered at. */
  readonly spawnId: string;
  readonly activeCharacter: string;
  readonly flags: Readonly<Record<string, number | boolean>>;
  readonly inventory: Readonly<Record<string, number>>;
  readonly respawn: { readonly roomId: string; readonly spawnId: string } | null;
  /** False when a limit cut the stage's search short. */
  readonly complete: boolean;
  readonly nodes: number;
  /** A verified replay from the start of the game to the stage's first landing. */
  readonly witness: Witness;
  /** The way back to the room the game starts in (A-3c2). */
  readonly return: StageReturn;
}

export interface WorldReport {
  readonly start: {
    readonly roomId: string;
    readonly spawnId: string;
    readonly feelProfile: string;
  };
  /** False when a limit cut the analysis short: unreached footholds may be reachable. */
  readonly complete: boolean;
  /** Every room of the pack, in id order. */
  readonly rooms: readonly RoomReach[];
  /** The stages solved, in the order they were solved (novelty first, ADR-0029). */
  readonly stages: readonly StageReport[];
  /**
   * Ids of the stages with no way back found (A-3c2: `return.status` is `notFound`), decided or
   * not (`return.explored`).
   */
  readonly stuck: readonly number[];
  readonly limits: SolveReport['limits'] & { readonly maxStages: number };
  readonly stats: {
    readonly stages: number;
    /** Search nodes over all stages. */
    readonly nodes: number;
    readonly macros: number;
    readonly timeouts: number;
    /** Macros that ended the game (ADR-0028): dead ends. */
    readonly gameOvers: number;
    /** Witness replays run through `runReplayHeadless` and checked. */
    readonly replaysVerified: number;
    /** Ways back (A-3c2) verified, one per stage outside the home room at most. */
    readonly returnsVerified: number;
    /**
     * Stages searched again while following a way back (A-3c2): the stored frames of a step did
     * not replay from the world the route arrived with.
     */
    readonly returnSearches: number;
  };
  readonly totals: { readonly steps: number; readonly elapsedMs?: number };
}
