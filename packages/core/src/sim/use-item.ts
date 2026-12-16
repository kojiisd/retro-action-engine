import type { CollisionGrid } from '../collision/grid';
import { useItemTarget } from '../input/frame';
import type { PackRuntime } from '../runtime/pack';
import type { World } from '../world/world';
import { startRoomChange } from './exits';

// `roomGrid` lives in sim.ts, which imports this module; take it as an argument instead.
type GridOf = (runtime: PackRuntime, roomId: string) => CollisionGrid;

/**
 * Items used from the menu (ADR-0030). As of M3-8 the only use is going back to the save point
 * last touched (`returnsToSavePoint`).
 */

/**
 * Whether the party can use item `itemId` now (ADR-0030), and why not: `noUse` for an item with
 * no use, `notHeld`, `noSavePoint` before any save point was touched, `blocked` in a room that
 * forbids it, `busy` while a room change, a character going down or the game over holds the game.
 */
export type ItemCheck = 'ok' | 'noUse' | 'notHeld' | 'noSavePoint' | 'blocked' | 'busy';

export function itemCheck(world: World, runtime: PackRuntime, itemId: string): ItemCheck {
  const item = runtime.items?.[itemId];
  if (item?.returnsToSavePoint !== true) return 'noUse';
  if ((world.inventory[itemId] ?? 0) < 1) return 'notHeld';
  const back = world.respawn;
  if (back === null || runtime.rooms[back.roomId]?.spawns[back.spawnId] === undefined) {
    return 'noSavePoint';
  }
  if (runtime.rooms[world.roomId]?.returnBlocked === true) return 'blocked';
  const holding =
    world.transition.phase !== 'none' || world.down.phase !== 'none' || world.gameOver;
  return holding ? 'busy' : 'ok';
}

/** Whether the party can use item `itemId` now (ADR-0030). */
export function itemUsable(world: World, runtime: PackRuntime, itemId: string): boolean {
  return itemCheck(world, runtime, itemId) === 'ok';
}

/**
 * A use-item command (ADR-0030): when the item can be used, the room change to the save point
 * starts, as a warp does (ADR-0018), and the result says so; otherwise the command is dropped.
 * `entered` is true when the party is in the new room already (no dark phase).
 */
export function useItemStep(
  world: World,
  runtime: PackRuntime,
  gridOf: GridOf,
  command: number | undefined,
): { readonly used: boolean; readonly entered: boolean } {
  const index = useItemTarget(command);
  if (index === undefined || runtime.items === undefined) return NOT_USED;
  const itemId = Object.keys(runtime.items)[index];
  if (itemId === undefined || !itemUsable(world, runtime, itemId)) return NOT_USED;
  const back = world.respawn as { roomId: string; spawnId: string };
  const entered = startRoomChange(world, runtime, gridOf, {
    toRoomId: back.roomId,
    spawnId: back.spawnId,
    kind: 'warp',
    effect: runtime.roomTransition?.effect ?? 'cut',
  });
  return { used: true, entered };
}

const NOT_USED = { used: false, entered: false } as const;
