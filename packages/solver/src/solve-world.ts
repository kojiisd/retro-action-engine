import {
  activeCharacter,
  type CharacterDef,
  type CollisionGrid,
  canSwitch,
  closedCells,
  createWorld,
  FX_ONE,
  type PackRuntime,
  resolveFeel,
  roomGrid,
  type StartState,
  type World,
} from '@retro-action-engine/core';
import { FootholdIndex, mergeFootholds, standingOn } from './footholds';
import { type Budget, groundMacros, jumpHolds, type Macro } from './macros';
import { measureHighestJump, measureRise } from './probe';
import { explore, type MemberPlan, pathHelds, type SearchContext } from './search';
import { DEFAULTS } from './solve';
import type {
  Foothold,
  PlaceReport,
  RoomReach,
  SolverOptions,
  StageReport,
  WorldOptions,
  WorldReport,
} from './types';
import { verifyFromStart } from './witness';

/** `solveRoom`'s limits, and the stage limit (ADR-0029). */
const WORLD_DEFAULTS = { ...DEFAULTS, maxStages: 256 } as const;

/**
 * The runtime without enemies (ADR-0029, the owner's call): no enemy, so no projectile and no
 * drop either. Exits, pickups, event zones, save points and HP stay as the pack has them.
 */
function withoutEnemies(runtime: PackRuntime): PackRuntime {
  const rooms: Record<string, PackRuntime['rooms'][string]> = {};
  for (const id of Object.keys(runtime.rooms).sort()) {
    const room = runtime.rooms[id] as PackRuntime['rooms'][string];
    const { enemies: _enemies, ...rest } = room;
    rooms[id] = rest;
  }
  return { ...runtime, rooms };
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
 * Reachability over the whole game (ADR-0029, A-3a): from the start state, which rooms the party
 * gets into and which footholds of each room it stands on, through exits, pickups, event zones,
 * save points and the pack's HP rules (enemies are taken out). The search goes stage by stage: a
 * stage is a room entered with some key state (flags, items, respawn point), solved from the
 * exact world it was entered with; a landing in another room or with another key state starts
 * the next stage.
 *
 * Sound, not complete: every "reached" and every stage comes with one replay from the start of
 * the game that was run with `runReplayHeadless` and checked. "Unreached" means "not found
 * within the macros and limits"; A-3a proves nothing impossible.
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
  const vQuantum =
    options.vQuantum ??
    Math.max(1, Math.min(...plans.map((plan) => Math.floor(plan.feel.runSpeed / 2))));

  // Per room: the plans (with `up` where a door is) and the terrain footholds.
  const roomPlans = new Map<string, readonly MemberPlan[]>();
  const terrains = new Map<string, RoomTerrain>();
  const plansIn = (roomId: string): readonly MemberPlan[] => {
    let found = roomPlans.get(roomId);
    if (found === undefined) {
      const doors = runtime.rooms[roomId]?.exits?.some((exit) => exit.kind === 'door') ?? false;
      const up: Macro = { kind: 'up' };
      found = doors ? plans.map((plan) => ({ ...plan, ground: [...plan.ground, up] })) : plans;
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
  const stageReports: StageReport[] = [];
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
    if (stages.length >= limits.maxStages) {
      complete = false;
      return;
    }
    const id = stages.length;
    byKey.set(key, id);
    stages.push({ id, parent, cause, world, held, helds, macros: depth });
  };
  addStage(first, 0, [], -1, 'start', 0);

  for (let next = 0; next < stages.length && !budget.exhausted; next++) {
    const stage = stages[next] as Stage;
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
    const leaves = (world: World) => world.roomId !== roomId || keyState(world) !== keys;
    const search = explore(context, { world: stage.world, held: stage.held, leaves }, budget);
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
      addStage(
        hit.world,
        hit.held,
        [...stage.helds, ...hit.helds],
        stage.id,
        cause,
        stage.macros + hit.depth,
      );
    }
  }
  if (budget.exhausted) complete = false;

  const rooms: RoomReach[] = Object.keys(runtime.rooms)
    .sort()
    .map((roomId) => {
      const terrain = terrainOf(roomId);
      const reached = reachedRuns.get(roomId);
      const footholds: PlaceReport[] = terrain.runs.map((run, index) => {
        const hit = reached?.get(index);
        if (hit === undefined) return { ...run, status: 'unreached' };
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
      return {
        roomId,
        entered: stageReports.some((stage) => stage.roomId === roomId),
        footholds,
      };
    });

  const elapsed =
    startedAt === undefined || options.now === undefined
      ? {}
      : { elapsedMs: options.now() - startedAt };
  return {
    start: { roomId: start.roomId, spawnId: start.spawnId, feelProfile: start.feelProfile },
    complete,
    rooms,
    stages: stageReports,
    limits,
    stats: {
      stages: stageReports.length,
      nodes,
      macros,
      timeouts,
      gameOvers,
      replaysVerified,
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
