import {
  activeCharacter,
  attackTicks,
  type CharacterDef,
  type CollisionGrid,
  canSwitch,
  cloneWorld,
  closedCells,
  createWorld,
  FX_ONE,
  hashWorld,
  itemCheck,
  type PackRuntime,
  resolveFeel,
  roomGrid,
  type StartState,
  useItemCommand,
  type World,
} from '@retro-action-engine/core';
import { FootholdIndex, mergeFootholds, standingOn } from './footholds';
import {
  type Budget,
  groundMacros,
  jumpHolds,
  type Macro,
  rests,
  runFrames,
  runMacro,
  type Sim,
} from './macros';
import { measureHighestJump, measureRise } from './probe';
import { explore, type MemberPlan, pathHelds, type SearchContext } from './search';
import { DEFAULTS, ProofError } from './solve';
import type {
  Foothold,
  PlaceReport,
  RoomReach,
  SolverOptions,
  StageReport,
  StageReturn,
  WorldOptions,
  WorldReport,
} from './types';
import { verifyFromStart, WitnessError } from './witness';
import { WorldProofs } from './world-proofs';

/** `solveRoom`'s limits, and the stage limit (ADR-0029). */
const WORLD_DEFAULTS = { ...DEFAULTS, maxStages: 256 } as const;

/**
 * The runtime without enemies (ADR-0029, the owner's call): no enemy, so no projectile and no
 * drop either. Exits, pickups, event zones, save points and HP stay as the pack has them. The
 * witnesses of `solveWorld` replay on this runtime: with the enemies the same input can end
 * elsewhere.
 */
export function withoutEnemies(runtime: PackRuntime): PackRuntime {
  const rooms: Record<string, PackRuntime['rooms'][string]> = {};
  for (const id of Object.keys(runtime.rooms).sort()) {
    const room = runtime.rooms[id] as PackRuntime['rooms'][string];
    const { enemies: _enemies, ...rest } = room;
    rooms[id] = rest;
  }
  return { ...runtime, rooms };
}

/**
 * What a stage brings (ADR-0029): the room with its entry, and each flag and item value and the
 * respawn point paired with that room. A stage whose features are not seen yet in any solved stage
 * is solved first. Pairing with the room makes "back in the first room with a new flag" new, so
 * the search returns to rooms whose terrain the flag may have changed.
 */
function features(world: World): string[] {
  const room = `${world.roomId}/${world.party.spawnId}`;
  const list = [`room:${room}`];
  for (const id of Object.keys(world.flags).sort())
    list.push(`${room}|flag:${id}=${String(world.flags[id])}`);
  for (const id of Object.keys(world.inventory).sort())
    list.push(`${room}|item:${id}=${world.inventory[id]}`);
  if (world.respawn !== null)
    list.push(`${room}|respawn:${world.respawn.roomId}/${world.respawn.spawnId}`);
  return list;
}

/** Flags, items and the respawn point, as one string with a fixed order (ADR-0029). */
function keyState(world: World): string {
  const flags = Object.keys(world.flags)
    .sort()
    .map((id) => `${id}=${String(world.flags[id])}`);
  const items = Object.keys(world.inventory)
    .sort()
    .map((id) => `${id}=${world.inventory[id]}`);
  const respawn = world.respawn === null ? '' : `${world.respawn.roomId}/${world.respawn.spawnId}`;
  return `${flags.join(',')}|${items.join(',')}|${respawn}`;
}

/**
 * Which states share a stage (ADR-0029): room, entry spawn, key state, and the active member when
 * the party cannot switch (a party that can switch tries both in the stage's search).
 */
const stageKey = (world: World, switching: boolean) =>
  `${world.roomId}|${world.party.spawnId}|${switching ? '' : world.party.activeIndex}|${keyState(world)}`;

/**
 * A way out of a stage that the search took (A-3c2): a landing in another stage, from the
 * stage's entering world. `item`: through the return item (ADR-0030).
 */
interface StageEdge {
  /** The stage key of the landing. */
  readonly to: string;
  /** Frames from the stage's entering world (`Stage.world`) to the landing. */
  readonly helds: readonly number[];
  readonly held: number;
  readonly world: World;
  readonly depth: number;
  readonly item: boolean;
}

/** A landing reached from some world, with the frames that lead there. */
interface Hop {
  readonly helds: readonly number[];
  readonly held: number;
  readonly world: World;
  readonly depth: number;
}

const sameState = (a: World, b: World) => {
  const [ah, al] = hashWorld(a);
  const [bh, bl] = hashWorld(b);
  return ah === bh && al === bl;
};

/**
 * The use-item command of the return item (ADR-0030) that would take the party to another room
 * now, or undefined: the first item of the pack's order that the rules let the party use, when
 * the respawn point is in another room (in its own room the item cannot leave the stage).
 */
function returnCommand(runtime: PackRuntime, world: World): number | undefined {
  if (world.respawn === null || world.respawn.roomId === world.roomId) return undefined;
  const ids = Object.keys(runtime.items ?? {});
  const index = ids.findIndex((id) => itemCheck(world, runtime, id) === 'ok');
  return index < 0 ? undefined : useItemCommand(index);
}

interface Stage {
  readonly id: number;
  readonly parent: number;
  readonly cause: StageReport['cause'];
  readonly world: World;
  readonly held: number;
  /** Held masks from the start of the game to the stage's first landing. */
  readonly helds: readonly number[];
  readonly macros: number;
}

/** The room's terrain footholds (no gimmick walls), merged into runs for the party. */
interface RoomTerrain {
  readonly grid: CollisionGrid;
  readonly index: FootholdIndex;
  readonly runs: readonly Foothold[];
  readonly runOf: readonly number[];
}

/**
 * Reachability over the whole game (ADR-0029, A-3a and A-3b): from the start state, which rooms
 * the party gets into and which footholds of each room it stands on, through exits, pickups,
 * event zones, save points, the sword (breakables and switches), ladders and the pack's HP rules
 * (enemies are taken out; the witnesses replay on `withoutEnemies(runtime)`). The search goes stage by stage: a
 * stage is a room entered with some key state (flags, items, respawn point), solved from the
 * exact world it was entered with; a landing in another room or with another key state starts
 * the next stage.
 *
 * Sound, not complete: every "reached" and every stage comes with one replay from the start of
 * the game that was run with `runReplayHeadless` and checked. "Unreached" means "not found
 * within the macros and limits", unless it carries a proven `blocker` (A-3c1, `WorldProofs`):
 * then no input sequence gets there, with the enemies or without them.
 */
export function solveWorld(
  packRuntime: PackRuntime,
  start: StartState,
  options: WorldOptions = {},
): WorldReport {
  const runtime = withoutEnemies(packRuntime);
  const startedAt = options.now?.();
  const limits: WorldReport['limits'] = {
    xQuantum: options.xQuantum ?? Math.max(FX_ONE, Math.floor((runtime.tileSize * FX_ONE) / 8)),
    jumpHoldSamples: options.jumpHoldSamples ?? WORLD_DEFAULTS.jumpHoldSamples,
    maxMacroTicks: options.maxMacroTicks ?? WORLD_DEFAULTS.maxMacroTicks,
    maxNodes: options.maxNodes ?? WORLD_DEFAULTS.maxNodes,
    maxSteps: options.maxSteps ?? WORLD_DEFAULTS.maxSteps,
    maxStages: options.maxStages ?? WORLD_DEFAULTS.maxStages,
  };
  const budget: Budget = { steps: 0, maxSteps: limits.maxSteps, exhausted: false };

  const first = createWorld(runtime, start);
  const memberIds = [...first.party.members];
  const members = memberIds.map((id) => runtime.characters[id] as CharacterDef);
  const switching = canSwitch(first, runtime);
  const plans = memberPlans(runtime, members, start.feelProfile, switching, limits);
  // Built from the pack as it is: the enemies decide where height proofs are left out.
  const proofs = WorldProofs.of(packRuntime, start, members, switching);
  const vQuantum =
    options.vQuantum ??
    Math.max(1, Math.min(...plans.map((plan) => Math.floor(plan.feel.runSpeed / 2))));

  // Per room: the plans (with `up` where a door is) and the terrain footholds.
  const roomPlans = new Map<string, readonly MemberPlan[]>();
  const terrains = new Map<string, RoomTerrain>();
  const plansIn = (roomId: string): readonly MemberPlan[] => {
    let found = roomPlans.get(roomId);
    if (found === undefined) {
      found = plans.map((plan) => roomPlan(runtime, roomId, plan));
      roomPlans.set(roomId, found);
    }
    return found;
  };
  const terrainOf = (roomId: string): RoomTerrain => {
    let found = terrains.get(roomId);
    if (found === undefined) {
      const grid = roomGrid(runtime, roomId);
      const index = new FootholdIndex(grid, members);
      found = { grid, index, ...mergeFootholds(index, memberIds) };
      terrains.set(roomId, found);
    }
    return found;
  };

  const stages: Stage[] = [];
  /** Per stage id: the ways out its search took (A-3c2). */
  const edgesOf: StageEdge[][] = [];
  const stageReports: Array<Omit<StageReport, 'return'>> = [];
  const byKey = new Map<string, number>();
  /** Per room, per run: the replay of the first time it was stood on. */
  const reachedRuns = new Map<
    string,
    Map<number, { helds: number[]; world: World; macros: number }>
  >();
  let complete = true;
  let nodes = 0;
  let macros = 0;
  let timeouts = 0;
  let gameOvers = 0;
  let replaysVerified = 0;

  const addStage = (
    world: World,
    held: number,
    helds: readonly number[],
    parent: number,
    cause: StageReport['cause'],
    depth: number,
  ) => {
    const key = stageKey(world, switching);
    if (byKey.has(key)) return;
    const id = stages.length;
    byKey.set(key, id);
    stages.push({ id, parent, cause, world, held, helds, macros: depth });
  };
  addStage(first, 0, [], -1, 'start', 0);

  // Novelty first (ADR-0029, A-3b): the waiting stage with the most features no solved stage
  // had, then the one found first. The order only decides what the limits leave out.
  const done: boolean[] = [];
  /** Per stage id: solved, and its search ran to the end (A-4: a stuck stage is decided). */
  const fullySearched: boolean[] = [];
  const seen = new Set<string>();
  const novelty = (stage: Stage) => features(stage.world).filter((f) => !seen.has(f)).length;
  const nextStage = (): Stage | undefined => {
    let best: Stage | undefined;
    let bestNovelty = -1;
    for (const stage of stages) {
      if (done[stage.id] === true) continue;
      const n = novelty(stage);
      if (n > bestNovelty) {
        best = stage;
        bestNovelty = n;
      }
    }
    return best;
  };
  let solved = 0;
  /** The search of one stage, from `world` (its entering world, or another one of the stage). */
  const searchStage = (stage: Stage, world: World, held: number) => {
    const roomId = stage.world.roomId;
    const grid = roomGrid(runtime, roomId);
    const context: SearchContext = {
      runtime,
      grid,
      footholds: new FootholdIndex(grid, members, closedCells(stage.world, runtime)),
      members: plansIn(roomId),
      xQuantum: limits.xQuantum,
      vQuantum,
      maxMacroTicks: limits.maxMacroTicks,
      maxNodes: limits.maxNodes,
      settle: true,
    };
    const keys = keyState(stage.world);
    const leaves = (w: World) => w.roomId !== roomId || keyState(w) !== keys;
    return explore(context, { world, held, leaves }, budget);
  };
  /**
   * The return item used at a landing (ADR-0030, A-3c2): the room change to the respawn point,
   * run until the body rests there. Undefined when the rules do not let the party use it.
   */
  const useReturnItem = (world: World, held: number): Hop | undefined => {
    const command = returnCommand(runtime, world);
    if (command === undefined) return undefined;
    const sim: Sim = {
      world: cloneWorld(world),
      runtime,
      held,
      helds: [],
      budget,
      maxTicks: limits.maxMacroTicks,
      settle: true,
    };
    macros++;
    const outcome = runMacro(sim, { kind: 'useItem', command }, () => 0);
    if (outcome.status === 'gameOver') gameOvers++;
    if (outcome.status === 'timeout') timeouts++;
    if (outcome.status !== 'landed') return undefined;
    return { helds: sim.helds, held: sim.held, world: sim.world, depth: 1 };
  };

  for (let stage = nextStage(); stage !== undefined && !budget.exhausted; stage = nextStage()) {
    if (solved >= limits.maxStages) {
      // Stages found but not solved: the report is not complete.
      complete = false;
      break;
    }
    solved++;
    done[stage.id] = true;
    for (const feature of features(stage.world)) seen.add(feature);
    const roomId = stage.world.roomId;
    const grid = roomGrid(runtime, roomId);
    const search = searchStage(stage, stage.world, stage.held);
    const edges: StageEdge[] = [];
    edgesOf[stage.id] = edges;
    fullySearched[stage.id] = search.complete;
    complete &&= search.complete;
    nodes += search.nodes.length;
    macros += search.macros;
    timeouts += search.timeouts;
    gameOvers += search.gameOvers;

    // The stage's own first landing: its root node, or the landing that left at once.
    const root = search.nodes[0];
    const rootHelds = [...stage.helds, ...(root?.helds ?? search.leaving[0]?.helds ?? [])];
    const rootWorld = root?.world ?? search.leaving[0]?.world;
    if (rootWorld === undefined) {
      // The game ended (or the limits hit) before the first landing: nothing to report here.
      continue;
    }
    const witness = verifyFromStart(runtime, start, rootHelds, rootWorld);
    replaysVerified++;
    stageReports.push({
      id: stage.id,
      parent: stage.parent,
      cause: stage.cause,
      roomId,
      spawnId: stage.world.party.spawnId,
      activeCharacter: memberIds[stage.world.party.activeIndex] as string,
      flags: { ...stage.world.flags },
      inventory: { ...stage.world.inventory },
      respawn: stage.world.respawn === null ? null : { ...stage.world.respawn },
      complete: search.complete,
      nodes: search.nodes.length,
      witness: { replay: witness, ticks: rootWorld.tick, macros: stage.macros },
    });

    // Footholds stood on in this stage, first time only (stages and nodes in search order).
    const terrain = terrainOf(roomId);
    let reached = reachedRuns.get(roomId);
    if (reached === undefined) {
      reached = new Map();
      reachedRuns.set(roomId, reached);
    }
    for (const node of search.nodes) {
      const on = standingOn(grid, terrain.index, node.world, activeCharacter(node.world, runtime));
      for (const index of on) {
        const run = terrain.runOf[index] as number;
        if (reached.has(run)) continue;
        reached.set(run, {
          helds: [...stage.helds, ...pathHelds(search.nodes, node.id)],
          world: node.world,
          macros: stage.macros + node.depth,
        });
      }
    }

    for (const hit of search.leaving) {
      const cause = hit.world.roomId === roomId ? 'state' : 'room';
      edges.push({ ...hit, to: stageKey(hit.world, switching), item: false });
      addStage(
        hit.world,
        hit.held,
        [...stage.helds, ...hit.helds],
        stage.id,
        cause,
        stage.macros + hit.depth,
      );
    }

    // The return item, once per stage from its first landing (A-3c2): it goes to the respawn
    // point from anywhere the rules allow, so where in the stage it is used does not matter.
    if (root !== undefined) {
      const used = useReturnItem(root.world, root.held);
      if (used !== undefined) {
        const helds = [...root.helds, ...used.helds];
        edges.push({ ...used, helds, to: stageKey(used.world, switching), item: true });
        addStage(
          used.world,
          used.held,
          [...stage.helds, ...helds],
          stage.id,
          'item',
          stage.macros + 1,
        );
      }
    }
  }
  if (budget.exhausted) complete = false;

  // A-3c2: from each stage, a verified way back to the room the game starts in.
  const home = start.roomId;
  let returnsVerified = 0;
  let returnSearches = 0;
  /**
   * The shortest chain of edges from stage `from` to a stage in the home room (breadth first,
   * edges in the order the search found them), or undefined. Item edges only when `withItem`.
   */
  const routeFrom = (from: number, withItem: boolean): StageEdge[] | undefined => {
    /** Per stage reached: the edge taken into it, and the stage it was taken from. */
    const via = new Map<number, { readonly from: number; readonly edge: StageEdge } | null>([
      [from, null],
    ]);
    const queue = [from];
    for (let i = 0; i < queue.length; i++) {
      const at = queue[i] as number;
      if ((stages[at] as Stage).world.roomId === home) {
        const path: StageEdge[] = [];
        for (let step = via.get(at); step != null; step = via.get(step.from)) {
          path.unshift(step.edge);
        }
        return path;
      }
      for (const edge of edgesOf[at] ?? []) {
        if (edge.item && !withItem) continue;
        const to = byKey.get(edge.to) as number;
        if (via.has(to)) continue;
        via.set(to, { from: at, edge });
        queue.push(to);
      }
    }
    return undefined;
  };
  /**
   * One edge of a route, taken from `world` (a world of the edge's stage, maybe not the one the
   * edge was found from): the edge itself when the worlds are the same; else its frames run again
   * from `world`; else the stage searched again from `world`. Every result is exact.
   */
  const hopFrom = (stage: Stage, world: World, held: number, edge: StageEdge): Hop | undefined => {
    if (sameState(world, stage.world)) return edge;
    const sim: Sim = {
      world: cloneWorld(world),
      runtime,
      held,
      helds: [],
      budget,
      maxTicks: edge.helds.length,
    };
    if (
      runFrames(sim, edge.helds) &&
      rests(sim.world) &&
      sim.world.transition.phase === 'none' &&
      sim.world.down.phase === 'none' &&
      stageKey(sim.world, switching) === edge.to
    ) {
      return { helds: sim.helds, held: sim.held, world: sim.world, depth: edge.depth };
    }
    returnSearches++;
    const search = searchStage(stage, world, held);
    nodes += search.nodes.length;
    macros += search.macros;
    // The search does not use the item: an item step that did not run again is not found here.
    return search.leaving.find((h) => stageKey(h.world, switching) === edge.to);
  };
  /** Follows a route from the stage's entering world; the frames from the start of the game. */
  const follow = (from: Stage, route: readonly StageEdge[]) => {
    let at = from;
    let world = from.world;
    let held = from.held;
    let depth = from.macros;
    const helds = [...from.helds];
    const ids = [from.id];
    for (const edge of route) {
      const hop = hopFrom(at, world, held, edge);
      if (hop === undefined) return undefined;
      helds.push(...hop.helds);
      ({ world, held } = hop);
      depth += hop.depth;
      at = stages[byKey.get(edge.to) as number] as Stage;
      ids.push(at.id);
    }
    return { helds, world, depth, ids };
  };
  /**
   * Whether every stage reachable from `from` (its own included) was solved to the end within the
   * limits (A-4): then no way back was missed for want of a stage the limits left out.
   */
  const explored = (from: number): boolean => {
    if (budget.exhausted) return false;
    const seenStages = new Set([from]);
    const queue = [from];
    for (let i = 0; i < queue.length; i++) {
      const at = queue[i] as number;
      if (fullySearched[at] !== true) return false;
      for (const edge of edgesOf[at] ?? []) {
        const to = byKey.get(edge.to) as number;
        if (seenStages.has(to)) continue;
        seenStages.add(to);
        queue.push(to);
      }
    }
    return true;
  };
  const returnOf = (report: Omit<StageReport, 'return'>): StageReturn => {
    const stage = stages[report.id] as Stage;
    if (stage.world.roomId === home) return { status: 'home' };
    // Without the item first: a stage the item alone gets out of is worth knowing.
    for (const withItem of [false, true]) {
      const route = routeFrom(stage.id, withItem);
      if (route === undefined) continue;
      const end = follow(stage, route);
      if (end === undefined) continue;
      const replay = verifyFromStart(runtime, start, end.helds, end.world);
      if (end.world.roomId !== home) {
        // Each step ends in the stage the route names, the last one in the home room.
        throw new WitnessError(`the way back from stage ${stage.id} ends in ${end.world.roomId}`);
      }
      replaysVerified++;
      returnsVerified++;
      return {
        status: 'verified',
        route: end.ids,
        usesItem: route.some((edge) => edge.item),
        witness: { replay, ticks: end.world.tick, macros: end.depth },
      };
    }
    // Decided only when the stage graph from here is whole and holds no route at all (a route
    // whose replay did not join up leaves it undecided).
    const decided = explored(stage.id) && routeFrom(stage.id, true) === undefined;
    return { status: 'notFound', explored: decided };
  };
  const reports: StageReport[] = stageReports.map((report) => ({
    ...report,
    return: returnOf(report),
  }));
  if (budget.exhausted) complete = false;

  const rooms: RoomReach[] = Object.keys(runtime.rooms)
    .sort()
    .map((roomId) => {
      const terrain = terrainOf(roomId);
      const reached = reachedRuns.get(roomId);
      const footholds: PlaceReport[] = terrain.runs.map((run, index) => {
        const hit = reached?.get(index);
        const blocker = proofs.unreachable(roomId, run);
        if (hit === undefined) {
          return blocker === undefined
            ? { ...run, status: 'unreached' }
            : { ...run, status: 'unreached', blocker };
        }
        if (blocker !== undefined) {
          // A verified witness stands on it: the proof is wrong (ADR-0015, ADR-0029).
          throw new ProofError(
            `${roomId}/${run.id} was reached, but proven unreachable (${blocker.reason})`,
          );
        }
        const replay = verifyFromStart(runtime, start, hit.helds, hit.world, {
          ...terrain,
          run: index,
        });
        replaysVerified++;
        return {
          ...run,
          status: 'reached',
          witness: { replay, ticks: hit.world.tick, macros: hit.macros },
        };
      });
      const entered = stageReports.some((stage) => stage.roomId === roomId);
      const roomProofs = proofs.proofsOf(roomId);
      if (entered && roomProofs.noEntry) {
        throw new ProofError(`${roomId} was entered, but proven never entered`);
      }
      return { roomId, entered, footholds, proofs: roomProofs };
    });

  const elapsed =
    startedAt === undefined || options.now === undefined
      ? {}
      : { elapsedMs: options.now() - startedAt };
  return {
    start: { roomId: start.roomId, spawnId: start.spawnId, feelProfile: start.feelProfile },
    complete,
    rooms,
    stages: reports,
    stuck: reports.filter((r) => r.return.status === 'notFound').map((r) => r.id),
    limits,
    stats: {
      stages: stageReports.length,
      nodes,
      macros,
      timeouts,
      gameOvers,
      replaysVerified,
      returnsVerified,
      returnSearches,
    },
    totals: { steps: budget.steps, ...elapsed },
  };
}

/** Search plans for the members, as `solveRoom` makes them (ADR-0015). */
function memberPlans(
  runtime: PackRuntime,
  members: readonly CharacterDef[],
  feelProfile: string,
  switching: boolean,
  limits: Required<Pick<SolverOptions, 'jumpHoldSamples'>>,
): MemberPlan[] {
  const profile = runtime.feel[feelProfile];
  if (profile === undefined) {
    throw new RangeError(`feel profile "${feelProfile}" is not defined`);
  }
  return members.map((character) => {
    const feel = resolveFeel(profile, character.feelOverrides);
    const rise = measureRise(runtime, character, feelProfile);
    const best = measureHighestJump(runtime, character, feelProfile).hold;
    const holds = jumpHolds(feel, rise.ticks, limits.jumpHoldSamples, best);
    return { character, feel, holds, ground: groundMacros(feel, holds, switching) };
  });
}

/**
 * The macros of one member in one room (ADR-0029), decided from the pack data: `up` where a
 * door is; swings where a gimmick reacts to the sword (`breakable`, `switch`) and the character
 * has an attack; ladder macros where a ladder is and the feel can climb. Exported for its tests
 * only (not from the package index).
 */
export function roomPlan(runtime: PackRuntime, roomId: string, plan: MemberPlan): MemberPlan {
  const room = runtime.rooms[roomId];
  const ground: Macro[] = [...plan.ground];
  if (room?.exits?.some((exit) => exit.kind === 'door') === true) {
    ground.push({ kind: 'up' });
  }
  const struck = room?.gimmicks?.some((g) => g.type === 'breakable' || g.type === 'switch');
  if (struck === true && (attackTicks(plan.character) ?? 0) > 0) {
    ground.push({ kind: 'swing', dir: -1 }, { kind: 'swing', dir: 1 });
  }
  const climbSpeed = plan.feel.climbSpeed ?? 0;
  const ladderIds = new Set(room?.tileClasses.filter((c) => c.ladder === true).map((c) => c.id));
  const ladders = room?.collision.some((id) => ladderIds.has(id)) ?? false;
  if (!ladders || climbSpeed <= 0) {
    return { ...plan, ground };
  }
  ground.push({ kind: 'grab', dir: 'up' }, { kind: 'grab', dir: 'down' });
  const ladder: Macro[] = [
    { kind: 'climb', dir: 'up' },
    { kind: 'climb', dir: 'down' },
    { kind: 'letGo', steer: -1 },
    { kind: 'letGo', steer: 0 },
    { kind: 'letGo', steer: 1 },
  ];
  // One tile's length at the climbing speed, rounded up (both in Fx).
  const climbTicks = Math.ceil((runtime.tileSize * FX_ONE) / climbSpeed);
  return { ...plan, ground, ladder, climbTicks };
}
