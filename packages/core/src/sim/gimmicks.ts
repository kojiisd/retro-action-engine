import { CONTACT_GROUNDED } from '../collision/move';
import type { GimmickPlacement, PackRuntime } from '../runtime/pack';
import type { World } from '../world/world';
import { flagSet } from './blocking';
import { attackHitbox, type FxRect } from './hitbox';
import { giveItem, subjectHasAny } from './items';

/** Something the screen tells the player about, from one tick (ADR-0021). Not in the hash. */
export type Notice =
  | { readonly kind: 'pickup'; readonly itemId: string; readonly count: number }
  /** `up` at a save point (ADR-0027): the app offers to save. */
  | { readonly kind: 'savePoint'; readonly roomId: string; readonly spawnId: string };

/** The room spawn a save point adds (ADR-0027): its box's bottom center. */
export const savePointSpawnId = (objectId: number): string => `save:${objectId}`;

const overlaps = (a: FxRect, b: FxRect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** The active character's collision box, Fx. */
export function bodyRect(world: World): FxRect {
  const s = world.entities;
  const slot = s.slotOf(world.party.entityId);
  return {
    x: (s.x[slot] as number) + (s.colOx[slot] as number),
    y: (s.y[slot] as number) + (s.colOy[slot] as number),
    w: s.colW[slot] as number,
    h: s.colH[slot] as number,
  };
}

/**
 * The body at a save point (ADR-0027): everyone at full HP (the downed get up) unless it has
 * `heals: false` (ADR-0030), the point marked to come back to, and on `up` from the ground a
 * notice for the app to offer saving.
 */
function touchSavePoint(
  world: World,
  runtime: PackRuntime,
  g: GimmickPlacement,
  upPressed: boolean,
  notices: Notice[],
): void {
  const party = world.party;
  if (party.hp.length > 0 && g.heals !== false) {
    party.hp = party.members.map((id) => runtime.characters[id]?.hp?.max ?? 0);
  }
  const spawnId = savePointSpawnId(g.objectId);
  world.respawn = { roomId: world.roomId, spawnId };
  const s = world.entities;
  const grounded = ((s.contact[s.slotOf(party.entityId)] as number) & CONTACT_GROUNDED) !== 0;
  if (upPressed && grounded) notices.push({ kind: 'savePoint', roomId: world.roomId, spawnId });
}

/** Whether a gimmick is still there to draw: not picked up, not broken, not opened. */
export function gimmickShown(world: World, g: GimmickPlacement): boolean {
  return g.type === 'switch' || !flagSet(world, g.flag);
}

/**
 * Gimmicks in `interaction` (ADR-0021), in the room's order: the body picks up what it touches,
 * and the sword's hitbox breaks what the gating subject can break and presses switches.
 */
export function gimmickStep(
  world: World,
  runtime: PackRuntime,
  notices: Notice[],
  upPressed = false,
): void {
  const gimmicks = runtime.rooms[world.roomId]?.gimmicks;
  if (gimmicks === undefined || gimmicks.length === 0) return;
  const body = bodyRect(world);
  const hit = attackHitbox(world, runtime);
  for (const g of gimmicks) {
    if (flagSet(world, g.flag)) continue;
    if (g.type === 'pickup') {
      if (!overlaps(body, g.rect) || g.itemId === undefined) continue;
      const count = giveItem(world, runtime, g.itemId, g.count ?? 1);
      world.flags[g.flag] = true;
      notices.push({ kind: 'pickup', itemId: g.itemId, count });
    } else if (g.type === 'breakable') {
      if (hit === undefined || !overlaps(hit, g.rect)) continue;
      if (subjectHasAny(world, runtime, g.requiresAnyTag ?? [])) world.flags[g.flag] = true;
    } else if (g.type === 'switch') {
      if (hit !== undefined && overlaps(hit, g.rect)) world.flags[g.flag] = true;
    } else if (g.type === 'savePoint') {
      if (!overlaps(body, g.rect)) continue;
      touchSavePoint(world, runtime, g, upPressed, notices);
    }
  }
}
