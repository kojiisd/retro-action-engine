import type { PackRuntime, Progress } from '../runtime/pack';
import type { World } from '../world/world';

/**
 * A saved game's progress (ADR-0027): what a save keeps besides where it starts. The room's
 * passing state (enemies, drops, projectiles, the tick) is not kept (ADR-0011).
 */
export function progressOf(world: World): Progress {
  const visited: Record<string, number[]> = {};
  for (const room of Object.keys(world.visited).sort()) {
    visited[room] = [...(world.visited[room] ?? [])];
  }
  return {
    activeIndex: world.party.activeIndex,
    hp: [...world.party.hp],
    inventory: { ...world.inventory },
    flags: { ...world.flags },
    visited,
    respawn: world.respawn === null ? null : { ...world.respawn },
  };
}

/**
 * Puts a saved game's progress on a World just made for its party (before the body is placed).
 * Throws when it does not fit the party or the pack: the app checks saves before loading them.
 */
export function applyProgress(world: World, runtime: PackRuntime, progress: Progress): void {
  const party = world.party;
  if (
    !Number.isInteger(progress.activeIndex) ||
    progress.activeIndex < 0 ||
    progress.activeIndex >= party.members.length
  ) {
    throw new RangeError(`progress: activeIndex ${progress.activeIndex} is not a party member`);
  }
  if (progress.hp.length !== party.hp.length) {
    throw new RangeError(`progress: ${progress.hp.length} HP values for ${party.hp.length}`);
  }
  progress.hp.forEach((hp, i) => {
    const max = runtime.characters[party.members[i] as string]?.hp?.max ?? 0;
    if (!Number.isInteger(hp) || hp < 0 || hp > max) {
      throw new RangeError(`progress: HP ${hp} of member ${i} is out of 0..${max}`);
    }
  });
  const r = progress.respawn;
  if (r !== null && runtime.rooms[r.roomId]?.spawns[r.spawnId] === undefined) {
    throw new RangeError(`progress: respawn "${r.roomId}" / "${r.spawnId}" is not in the pack`);
  }
  party.activeIndex = progress.activeIndex;
  party.hp = [...progress.hp];
  world.inventory = {};
  for (const [id, count] of Object.entries(progress.inventory)) {
    const def = runtime.items?.[id];
    // Items the pack no longer has, or more than it allows, are dropped quietly.
    if (def !== undefined && Number.isInteger(count) && count > 0) {
      world.inventory[id] = Math.min(count, def.stack);
    }
  }
  world.flags = { ...progress.flags };
  world.visited = {};
  for (const [room, screens] of Object.entries(progress.visited)) {
    if (runtime.rooms[room] !== undefined) world.visited[room] = [...screens].sort((a, b) => a - b);
  }
  world.respawn = r === null ? null : { ...r };
}
