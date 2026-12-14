import {
  type CharacterDef,
  type CollisionContext,
  type CollisionGrid,
  effectiveTags,
  type FeelProfile,
  FX_ONE,
  type Fx,
  type PackRuntime,
  type RoomData,
  resolveFeel,
  roomGrid,
  type StartState,
  savePointSpawnId,
  solidAt,
} from '@retro-action-engine/core';
import { measureHopBound, measureRiseBound } from './probe';
import { floodRegion } from './proofs';
import type { Foothold, ProvenBlocker, RoomProofs } from './types';

const sameCollider = (a: CharacterDef, b: CharacterDef) =>
  a.collider.w === b.collider.w &&
  a.collider.h === b.collider.h &&
  a.collider.ox === b.collider.ox &&
  a.collider.oy === b.collider.oy;

/** A run of ladder tiles in one column (ADR-0019), in Fx: the top of its first tile, the bottom of its last. */
interface Segment {
  readonly top: Fx;
  readonly bottom: Fx;
}

/** What the proofs know of one room. */
interface RoomState {
  readonly proofs: RoomProofs;
  readonly grid?: CollisionGrid;
  /** 1 for every cell of the open region (with a region proof). */
  readonly region?: Uint8Array;
  /** The highest level the feet can stand on (with a height proof). */
  readonly top?: Fx;
  readonly riseBound?: Fx;
}

/**
 * Proofs over the whole game (ADR-0029, A-3c1, "部屋をまたぐ「不可能」の証明"). Everything here
 * over-estimates where the party can go: every member with every tag any item grants, breakable
 * and gate gimmicks open, every exit usable whatever it requires. Outside that estimate nothing
 * can be reached, whatever the inputs, with or without the enemies. Nothing here is used to
 * report that a place can be reached.
 *
 * Built from the pack runtime as it is (with its enemies): the rooms with enemies get no height
 * proof.
 */
export class WorldProofs {
  private constructor(private readonly rooms: ReadonlyMap<string, RoomState>) {}

  static of(
    runtime: PackRuntime,
    start: StartState,
    members: readonly CharacterDef[],
    switching: boolean,
  ): WorldProofs {
    return new WorldProofs(new Estimate(runtime, start, members, switching).rooms());
  }

  /** The proofs of a room, for the report. */
  proofsOf(roomId: string): RoomProofs {
    return (this.rooms.get(roomId) as RoomState).proofs;
  }

  /** A proof that no input sequence from the start of the game stands on the foothold. */
  unreachable(roomId: string, foothold: Foothold): ProvenBlocker | undefined {
    const room = this.rooms.get(roomId);
    if (room === undefined) return undefined;
    if (room.proofs.noEntry) {
      return { certainty: 'proven', reason: 'noEntry' };
    }
    const { grid, region } = room;
    if (grid === undefined || region === undefined) return undefined;
    let open = false;
    for (let col = foothold.colFrom; col <= foothold.colTo && !open; col++) {
      const row = foothold.row - 1;
      open = row >= 0 && region[row * grid.widthTiles + col] === 1;
    }
    if (!open) {
      return { certainty: 'proven', reason: 'enclosed' };
    }
    const level = foothold.topPx * FX_ONE;
    if (room.top !== undefined && room.riseBound !== undefined && level < room.top) {
      return {
        certainty: 'proven',
        reason: 'tooHigh',
        riseNeeded: room.top - level,
        riseBound: room.riseBound,
      };
    }
    return undefined;
  }
}

/** The wide estimate of ADR-0029 (A-3c1), worked out room by room. */
class Estimate {
  private readonly T: number;
  private readonly first: CharacterDef;
  private readonly same: boolean;
  /** Every member with every tag: the fewest walls there can be. */
  private readonly widest: CollisionContext;
  /** No tag at all: the most floors there can be. */
  private readonly narrowest: CollisionContext = { abilityTags: new Set() };
  private readonly grids = new Map<string, CollisionGrid>();
  /** Spawns each room can be entered at; and those reached through an `edge` exit. */
  private readonly entries = new Map<string, Set<string>>();
  private readonly edgeEntries = new Set<string>();

  constructor(
    private readonly runtime: PackRuntime,
    private readonly start: StartState,
    private readonly members: readonly CharacterDef[],
    private readonly switching: boolean,
  ) {
    this.T = runtime.tileSize * FX_ONE;
    this.first = members[0] as CharacterDef;
    this.same = members.every((member) => sameCollider(member, this.first));
    const tags = new Set<string>();
    for (const member of members) {
      for (const tag of effectiveTags(member)) tags.add(tag);
    }
    for (const id of Object.keys(runtime.items ?? {}).sort()) {
      for (const tag of runtime.items?.[id]?.grants ?? []) tags.add(tag);
    }
    this.widest = { abilityTags: tags };
  }

  rooms(): Map<string, RoomState> {
    // Entries: the start, the respawn point of a saved game, then whatever the rooms entered so
    // far lead to, until nothing new turns up (finitely many spawns, so this ends).
    this.enter(this.start.roomId, this.start.spawnId, false);
    const respawn = this.start.progress?.respawn;
    if (respawn !== undefined && respawn !== null) {
      this.enter(respawn.roomId, respawn.spawnId, false);
    }
    for (let changed = true; changed; ) {
      changed = false;
      for (const roomId of [...this.entries.keys()].sort()) {
        const region = this.regionOf(roomId).region;
        for (const [toRoom, spawnId, edge] of this.leadsTo(roomId, region)) {
          changed = this.enter(toRoom, spawnId, edge) || changed;
        }
      }
    }
    const rooms = new Map<string, RoomState>();
    for (const roomId of Object.keys(this.runtime.rooms).sort()) {
      rooms.set(roomId, this.roomState(roomId));
    }
    return rooms;
  }

  private room(roomId: string): RoomData {
    return this.runtime.rooms[roomId] as RoomData;
  }

  private gridOf(roomId: string): CollisionGrid {
    let grid = this.grids.get(roomId);
    if (grid === undefined) {
      grid = roomGrid(this.runtime, roomId);
      this.grids.set(roomId, grid);
    }
    return grid;
  }

  /** Adds an entry; true when it is new. Spawns the room does not have are left out. */
  private enter(roomId: string, spawnId: string, edge: boolean): boolean {
    if (this.runtime.rooms[roomId]?.spawns[spawnId] === undefined) return false;
    const key = `${roomId}|${spawnId}`;
    let changed = false;
    if (edge && !this.edgeEntries.has(key)) {
      this.edgeEntries.add(key);
      changed = true;
    }
    let spawns = this.entries.get(roomId);
    if (spawns === undefined) {
      spawns = new Set();
      this.entries.set(roomId, spawns);
    }
    if (!spawns.has(spawnId)) {
      spawns.add(spawnId);
      changed = true;
    }
    return changed;
  }

  /** The cells breakable and gate gimmicks fill when closed (as `closedCells` in core). */
  private gimmickCells(roomId: string): Set<number> {
    const room = this.room(roomId);
    const cells = new Set<number>();
    for (const g of room.gimmicks ?? []) {
      if (g.type !== 'breakable' && g.type !== 'gate') continue;
      const col0 = Math.floor(g.rect.x / this.T);
      const row0 = Math.floor(g.rect.y / this.T);
      const cols = Math.floor(g.rect.w / this.T);
      const rows = Math.floor(g.rect.h / this.T);
      for (let r = row0; r < row0 + rows; r++) {
        for (let c = col0; c < col0 + cols; c++) cells.add(r * room.widthTiles + c);
      }
    }
    return cells;
  }

  private hasLadder(roomId: string): boolean {
    const grid = this.gridOf(roomId);
    return grid.collision.some((id) => grid.classById[id]?.ladder === true);
  }

  /** Cells a rectangle (Fx) overlaps, as [col, row]. */
  private cellsOf(x: Fx, y: Fx, w: Fx, h: Fx): Array<readonly [number, number]> {
    const cells: Array<readonly [number, number]> = [];
    const T = this.T;
    for (let row = Math.floor(y / T); row <= Math.floor((y + h - 1) / T); row++) {
      for (let col = Math.floor(x / T); col <= Math.floor((x + w - 1) / T); col++) {
        cells.push([col, row]);
      }
    }
    return cells;
  }

  /** The box at a spawn (the members' common box). */
  private boxAt(roomId: string, spawnId: string) {
    const spawn = this.room(roomId).spawns[spawnId] as { x: Fx; y: Fx };
    const c = this.first.collider;
    return { x: spawn.x + c.ox, y: spawn.y + c.oy, w: c.w, h: c.h };
  }

  /**
   * The open region of a room from all its entries (ADR-0015, "閉じた領域", with the cells of
   * the wide estimate), or why there is none.
   */
  private regionOf(roomId: string): {
    region?: Uint8Array;
    off?: RoomProofs['regionOff'];
  } {
    if (!this.same) return { off: 'colliders' };
    const grid = this.gridOf(roomId);
    if (this.hasLadder(roomId) && this.first.collider.w > this.T) return { off: 'wideOnLadder' };
    const gimmicks = this.gimmickCells(roomId);
    const closed = (col: number, row: number) => solidAt(grid, col, row, this.widest) === 'full';
    const starts: Array<readonly [number, number]> = [];
    for (const spawnId of [...(this.entries.get(roomId) ?? [])].sort()) {
      const box = this.boxAt(roomId, spawnId);
      for (const [col, row] of this.cellsOf(box.x, box.y, box.w, box.h)) {
        // The proof does not cover a box that starts in a wall or in a closed gimmick.
        const out = col < 0 || row < 0 || col >= grid.widthTiles || row >= grid.heightTiles;
        if (out || closed(col, row) || gimmicks.has(row * grid.widthTiles + col)) {
          return { off: 'entryBlocked' };
        }
        starts.push([col, row]);
      }
    }
    return { region: floodRegion(grid, closed, starts) };
  }

  /** Whether a rectangle (Fx) overlaps a cell of the region; always true without one. */
  private touches(
    roomId: string,
    region: Uint8Array | undefined,
    rect: { x: Fx; y: Fx; w: Fx; h: Fx },
  ): boolean {
    if (region === undefined) return true;
    const width = this.gridOf(roomId).widthTiles;
    return this.cellsOf(rect.x, rect.y, rect.w, rect.h).some(
      ([col, row]) => col >= 0 && col < width && row >= 0 && region[row * width + col] === 1,
    );
  }

  /**
   * Where a room can lead (ADR-0029, A-3c1, "入り口"): every exit the box can touch, whatever
   * the exit requires, and the save points it can touch (where it comes back to).
   */
  private leadsTo(
    roomId: string,
    region: Uint8Array | undefined,
  ): Array<readonly [roomId: string, spawnId: string, edge: boolean]> {
    const room = this.room(roomId);
    const found: Array<readonly [string, string, boolean]> = [];
    for (const exit of room.exits ?? []) {
      if (this.touches(roomId, region, exit.rect)) {
        found.push([exit.toRoomId, exit.spawnId, exit.kind === 'edge']);
      }
    }
    for (const g of room.gimmicks ?? []) {
      if (g.type === 'savePoint' && this.touches(roomId, region, g.rect)) {
        found.push([roomId, savePointSpawnId(g.objectId), false]);
      }
    }
    return found;
  }

  private roomState(roomId: string): RoomState {
    const spawns = this.entries.get(roomId);
    if (spawns === undefined) {
      return { proofs: { noEntry: true, region: false, height: false } };
    }
    const grid = this.gridOf(roomId);
    const { region, off } = this.regionOf(roomId);
    if (region === undefined) {
      return {
        proofs: {
          noEntry: false,
          region: false,
          height: false,
          ...(off === undefined ? {} : { regionOff: off }),
          heightOff: 'noRegion',
        },
      };
    }
    const heightOff = this.heightOff(roomId, spawns);
    const height = heightOff === undefined ? this.height(roomId, grid, region, spawns) : undefined;
    if (height === undefined) {
      return {
        grid,
        region,
        proofs: { noEntry: false, region: true, height: false, heightOff: heightOff ?? 'rules' },
      };
    }
    return {
      grid,
      region,
      top: height.top,
      riseBound: height.riseBound,
      proofs: { noEntry: false, region: true, height: true },
    };
  }

  /** Why a room gets no height proof, before measuring anything (ADR-0029, A-3c1, "高さ"). */
  private heightOff(roomId: string, spawns: ReadonlySet<string>): RoomProofs['heightOff'] {
    const room = this.room(roomId);
    if ((room.enemies?.length ?? 0) > 0) return 'enemies';
    const grid = this.gridOf(roomId);
    if (grid.collision.some((id) => grid.classById[id]?.medium !== undefined)) return 'media';
    if ([...spawns].some((spawnId) => this.edgeEntries.has(`${roomId}|${spawnId}`))) {
      return 'edgeEntry';
    }
    if (this.switching) {
      // As in `solveRoom` (ADR-0015, "パーティでの証明"): switch on the ground only, in place.
      const rules = this.runtime.rules.party.switch;
      if (!rules.requireGrounded || rules.placement !== 'same') return 'rules';
    }
    return undefined;
  }

  /**
   * The highest level the feet can stand on in a room (ADR-0029, A-3c1, "高さ"), or undefined
   * when there is no bound. Starts from the highest entry and climbs from level to level within
   * the rise bound, and up the ladders the feet can get to.
   */
  private height(
    roomId: string,
    grid: CollisionGrid,
    region: Uint8Array,
    spawns: ReadonlySet<string>,
  ): { top: Fx; riseBound: Fx } | undefined {
    const profile = this.start.feelProfile;
    const rise = Math.max(...this.members.map((m) => measureRiseBound(this.runtime, m, profile)));
    if (rise === Number.POSITIVE_INFINITY) return undefined;
    const feelOf = (m: CharacterDef) =>
      resolveFeel(this.runtime.feel[profile] as FeelProfile, m.feelOverrides);
    const climbers = this.members.filter((m) => (feelOf(m).climbSpeed ?? 0) > 0);
    const segments = climbers.length > 0 ? this.segments(grid, region) : [];
    let hop = 0;
    if (segments.length > 0) {
      for (const m of climbers) {
        hop = Math.max(hop, measureHopBound(this.runtime, m, profile) ?? 0);
      }
      if (hop === Number.POSITIVE_INFINITY) return undefined;
    }
    const fromLadder = Math.max(rise, hop);

    const { widthTiles, heightTiles } = grid;
    const gimmicks = this.gimmickCells(roomId);
    const supports = (col: number, row: number) =>
      gimmicks.has(row * widthTiles + col) || solidAt(grid, col, row, this.narrowest) !== 'none';
    // Rows with a floor under a cell of the region, lowest first (as in `Proofs`).
    const levels: Fx[] = [];
    for (let row = heightTiles - 1; row >= 1; row--) {
      for (let col = 0; col < widthTiles; col++) {
        if (region[(row - 1) * widthTiles + col] === 1 && supports(col, row)) {
          levels.push(row * this.T);
          break;
        }
      }
    }

    const h = this.first.collider.h;
    let top = Number.POSITIVE_INFINITY;
    for (const spawnId of spawns) {
      const box = this.boxAt(roomId, spawnId);
      top = Math.min(top, box.y + box.h);
    }
    const entered = segments.map(() => false);
    for (let changed = true; changed; ) {
      changed = false;
      let reach = top - rise;
      segments.forEach((segment, i) => {
        if (entered[i] === true) reach = Math.min(reach, segment.top - fromLadder);
      });
      segments.forEach((segment, i) => {
        // The box overlaps the ladder only while the feet are less than its height below it.
        if (entered[i] !== true && reach < segment.bottom + h) {
          entered[i] = true;
          changed = true;
        }
      });
      for (const level of levels) {
        if (level >= reach && level < top) {
          top = level;
          changed = true;
        }
      }
    }
    return { top, riseBound: rise };
  }

  /** The runs of ladder tiles with a cell in the region, column by column. */
  private segments(grid: CollisionGrid, region: Uint8Array): Segment[] {
    const { widthTiles, heightTiles } = grid;
    const ladderAt = (col: number, row: number) =>
      grid.classById[grid.collision[row * widthTiles + col] as number]?.ladder === true;
    const segments: Segment[] = [];
    for (let col = 0; col < widthTiles; col++) {
      for (let row = 0; row < heightTiles; ) {
        if (!ladderAt(col, row)) {
          row++;
          continue;
        }
        const from = row;
        let inRegion = false;
        for (; row < heightTiles && ladderAt(col, row); row++) {
          inRegion ||= region[row * widthTiles + col] === 1;
        }
        if (inRegion) segments.push({ top: from * this.T, bottom: row * this.T });
      }
    }
    return segments;
  }
}
