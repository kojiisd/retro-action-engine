import { toPxFloor } from '../fx/fx';
import type { PackRuntime } from '../runtime/pack';
import type { World } from '../world/world';
import { resolveAnimation } from './anim';
import { flagSet } from './blocking';
import { dropVisible } from './drops';
import { defOf, enemyRect, pxRect } from './enemies';
import { gimmickShown } from './gimmicks';
import { attackHitbox } from './hitbox';
import { activeCharacter } from './party';
import { projectileSprites } from './projectiles';

/**
 * One sprite to draw (docs/architecture.md 6). Integers and strings only, in a new object every
 * tick, so the renderer can never reach back into the World.
 */
export interface RenderSprite {
  readonly id: number;
  readonly atlas: string;
  readonly frame: string;
  /** Bottom-center position in px (floor). */
  readonly x: number;
  readonly y: number;
  readonly flipX: boolean;
  readonly depth: number;
  readonly visible: boolean;
  /** Moved without travelling this tick: do not interpolate from the previous position. */
  readonly teleported: boolean;
  /** Drawn all white this tick (a hit enemy, ADR-0022). */
  readonly flash?: boolean;
}

/** An entity's collision box in px (floor), for the debug drawing (ADR-0004, revision M2-3). */
export interface RenderCollider {
  readonly id: number;
  /** Top-left corner. */
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface RenderSnapshot {
  readonly tick: number;
  /** The room to draw (ADR-0018): its tiles change with it. */
  readonly room: string;
  /** Top-left of the view in room px (ADR-0009). */
  readonly camera: { readonly x: number; readonly y: number };
  /**
   * In ascending id order. The room's gimmicks (ADR-0021) come first, with negative ids
   * (-1 - their index in the room), behind the entities.
   */
  readonly sprites: readonly RenderSprite[];
  /** Collision boxes of the entities, in ascending id order. Drawn only by the debug display. */
  readonly colliders: readonly RenderCollider[];
  /** Attack hitboxes out this tick (ADR-0017), in ascending id order. Debug display only. */
  readonly hitboxes: readonly RenderCollider[];
}

/**
 * The `output` system (docs/architecture.md 4.3): what the renderer draws for this World. It
 * reads the World and never writes to it.
 */
export function renderSnapshot(
  world: World,
  runtime: PackRuntime,
  teleported = false,
): RenderSnapshot {
  const sprites: RenderSprite[] = gimmickSprites(world, runtime);
  const colliders: RenderCollider[] = [];
  const hitboxes: RenderCollider[] = [];
  if (world.party.members.length > 0) {
    const character = activeCharacter(world, runtime);
    const s = world.entities;
    const slot = s.slotOf(world.party.entityId);
    const anim = world.animation;
    const resolved = resolveAnimation(character, anim.name === '' ? 'idle' : anim.name);
    const sprite = character.sprite;
    const left = (s.x[slot] as number) + (s.colOx[slot] as number);
    const top = (s.y[slot] as number) + (s.colOy[slot] as number);
    colliders.push({
      id: world.party.entityId,
      x: toPxFloor(left),
      y: toPxFloor(top),
      // Width from the floored edges, so the box covers the pixels the body touches.
      w: toPxFloor(left + (s.colW[slot] as number) - 1) - toPxFloor(left) + 1,
      h: toPxFloor(top + (s.colH[slot] as number) - 1) - toPxFloor(top) + 1,
    });
    if (sprite !== undefined && resolved !== undefined) {
      const frame = resolved.def.frames[Math.min(anim.frame, resolved.def.frames.length - 1)];
      // The frame's hitbox while a swing is on, mirrored for a character facing left.
      const box = attackHitbox(world, runtime);
      if (box !== undefined) {
        hitboxes.push({
          id: world.party.entityId,
          x: toPxFloor(box.x),
          y: toPxFloor(box.y),
          w: toPxFloor(box.x + box.w - 1) - toPxFloor(box.x) + 1,
          h: toPxFloor(box.y + box.h - 1) - toPxFloor(box.y) + 1,
        });
      }
      // Going down (ADR-0025): flashing where it stopped, then lying (its `down` picture).
      const down = world.down.phase;
      const lying = down === 'fallen' ? sprite.animations.down?.frames[0]?.frame : undefined;
      sprites.push({
        id: world.party.entityId,
        atlas: sprite.atlas,
        frame: lying ?? (frame as { frame: string }).frame,
        x: toPxFloor(s.x[slot] as number),
        y: toPxFloor(s.y[slot] as number),
        flipX: world.controller.facing < 0,
        depth: 0,
        // Blinks every four ticks while it cannot be hurt (ADR-0022), but not while going down.
        visible:
          down !== 'none' ||
          !(world.tick < world.controller.invulnUntilTick && ((world.tick >> 2) & 1) === 1),
        teleported,
        ...(down === 'blink' ? { flash: ((world.tick >> 2) & 1) === 0 } : {}),
      });
      const soul = soulSprite(world, runtime, top);
      if (soul !== undefined) sprites.push(soul);
    }
  }
  // The enemies (ADR-0022), after the party entity: their ids are higher.
  const enemies = enemyOutput(world, runtime, teleported);
  sprites.push(...enemies.sprites);
  colliders.push(...enemies.colliders);
  return {
    tick: world.tick,
    room: world.roomId,
    camera: { x: world.camera.x, y: world.camera.y },
    sprites,
    colliders,
    hitboxes,
  };
}

/** Sprite id of the soul rising from a character gone down (ADR-0025). */
const SOUL_ID = -3_000_000;

/**
 * The soul while the active character lies down (ADR-0025): from the body's top (`top`, Fx),
 * rising at `riseSpeed`, its frames in a loop.
 */
function soulSprite(world: World, runtime: PackRuntime, top: number): RenderSprite | undefined {
  const soul = runtime.rules.hp?.down?.soul;
  if (world.down.phase !== 'fallen' || soul === undefined || soul.frames.length === 0) return;
  // Not once the game is over (ADR-0028): it would rise for ever.
  if (world.gameOver) return;
  // `output` runs after the tick was counted: the phase began on `since`, shown at `since + 1`.
  const elapsed = world.tick - 1 - world.down.since;
  const cycle = soul.frames.reduce((sum, f) => sum + f.ticks, 0);
  let t = cycle > 0 ? elapsed % cycle : 0;
  let frame = soul.frames[0] as { frame: string; ticks: number };
  for (const f of soul.frames) {
    frame = f;
    if (t < f.ticks) break;
    t -= f.ticks;
  }
  const s = world.entities;
  const slot = s.slotOf(world.party.entityId);
  return {
    id: SOUL_ID,
    atlas: soul.atlas,
    frame: frame.frame,
    x: toPxFloor(s.x[slot] as number),
    y: toPxFloor(top - soul.riseSpeed * Math.max(0, elapsed)),
    flipX: false,
    depth: 1,
    visible: true,
    teleported: elapsed <= 0,
  };
}

/** Depth of gimmick sprites: behind the entities (depth 0). */
const GIMMICK_DEPTH = -1;

/** The gimmicks still there in the room, drawn at the bottom-center of their box (ADR-0021). */
function gimmickSprites(world: World, runtime: PackRuntime): RenderSprite[] {
  const gimmicks = runtime.rooms[world.roomId]?.gimmicks ?? [];
  const out: RenderSprite[] = [];
  for (let index = gimmicks.length - 1; index >= 0; index--) {
    const g = gimmicks[index] as (typeof gimmicks)[number];
    const ref = g.type === 'switch' && flagSet(world, g.flag) ? (g.spriteOn ?? g.sprite) : g.sprite;
    if (ref === undefined || !gimmickShown(world, g)) continue;
    out.push({
      id: -1 - index,
      atlas: ref.atlas,
      frame: ref.frame,
      x: toPxFloor(g.rect.x + (g.rect.w >> 1)),
      y: toPxFloor(g.rect.y + g.rect.h),
      flipX: false,
      depth: GIMMICK_DEPTH,
      visible: true,
      // They never move: nothing to interpolate, in this room or the one before.
      teleported: true,
    });
  }
  return out;
}

/**
 * The enemies' sprites and boxes (ADR-0022), in ascending id order. A hit enemy flashes every
 * other two ticks while it cannot be hurt.
 */
function enemyOutput(
  world: World,
  runtime: PackRuntime,
  teleported: boolean,
): { sprites: RenderSprite[]; colliders: RenderCollider[] } {
  const sprites: RenderSprite[] = [];
  const colliders: RenderCollider[] = [];
  const s = world.entities;
  for (const e of world.enemies) {
    const def = defOf(runtime, e);
    const anim = def.sprite.animations[e.anim.name] ?? def.sprite.animations.idle;
    const frame = anim?.frames[Math.min(e.anim.frame, anim.frames.length - 1)];
    const slot = s.slotOf(e.id);
    colliders.push({ id: e.id, ...pxRect(enemyRect(world, e.id)) });
    if (frame === undefined) continue;
    sprites.push({
      id: e.id,
      atlas: def.sprite.atlas,
      frame: frame.frame,
      x: toPxFloor(s.x[slot] as number),
      y: toPxFloor(s.y[slot] as number),
      flipX: e.facing < 0,
      depth: 0,
      visible: true,
      teleported,
      flash: world.tick < e.invulnUntilTick && ((world.tick >> 1) & 1) === 0,
    });
  }
  // The effects of beaten enemies, after them (ADR-0022 revision). They do not move.
  for (const f of world.effects) {
    const effect = runtime.enemies?.[f.enemyId]?.defeatEffect;
    const frame = effect?.frames[f.frame];
    if (effect === undefined || frame === undefined) continue;
    sprites.push({
      id: EFFECT_ID_BASE - f.seq,
      atlas: effect.atlas,
      frame: frame.frame,
      x: toPxFloor(f.x),
      y: toPxFloor(f.y),
      flipX: false,
      depth: 0,
      visible: true,
      teleported: true,
    });
  }
  // What beaten enemies dropped, after the effects (ADR-0024). Each blinks before it goes.
  for (const d of world.drops) {
    const sprite = runtime.items?.[d.itemId]?.sprite;
    if (sprite === undefined) continue;
    sprites.push({
      id: DROP_ID_BASE - d.seq,
      atlas: sprite.atlas,
      frame: sprite.frame,
      x: toPxFloor(d.x),
      y: toPxFloor(d.y),
      flipX: false,
      depth: 0,
      visible: dropVisible(world, runtime, d),
      teleported,
    });
  }
  // Projectiles in flight, after the drops (ADR-0026).
  sprites.push(...projectileSprites(world, runtime, teleported));
  return { sprites, colliders };
}

/** Sprite ids of drops: `DROP_ID_BASE - seq`, apart from effects and gimmicks. */
const DROP_ID_BASE = -2_000_000;

/** Sprite ids of effects: `EFFECT_ID_BASE - seq`, apart from gimmicks (`-1 - index`). */
const EFFECT_ID_BASE = -1_000_000;
