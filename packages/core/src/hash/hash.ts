import { COLUMNS } from '../world/entity-store';
import type { World } from '../world/world';

/** `[hi, lo]`: two independent FNV-1a 32-bit lanes (ADR-0002). */
export type WorldHash = readonly [number, number];

const FNV_PRIME = 0x01000193;
/** Standard FNV-1a offset basis. */
const LANE_HI_BASIS = 0x811c9dc5;
/** Second lane: FNV-1a of the ASCII bytes "retro-action-engine", fixed so it never changes. */
const LANE_LO_BASIS = 0xea4bc20d;

/**
 * Byte-level FNV-1a over two lanes. Inputs:
 * - int32: 4 bytes, little-endian.
 * - bool: 1 byte (0 or 1).
 * - string: its length as int32, then each UTF-16 code unit as 2 bytes, little-endian.
 */
export class Hasher {
  private hi = LANE_HI_BASIS;
  private lo = LANE_LO_BASIS;

  byte(value: number): this {
    const b = value & 0xff;
    this.hi = Math.imul(this.hi ^ b, FNV_PRIME);
    this.lo = Math.imul(this.lo ^ b, FNV_PRIME);
    return this;
  }

  int32(value: number): this {
    if (!Number.isInteger(value) || value < -(2 ** 31) || value > 2 ** 32 - 1) {
      throw new RangeError(`hash: ${value} is not a 32-bit integer`);
    }
    const v = value | 0;
    return this.byte(v)
      .byte(v >>> 8)
      .byte(v >>> 16)
      .byte(v >>> 24);
  }

  bool(value: boolean): this {
    return this.byte(value ? 1 : 0);
  }

  string(value: string): this {
    this.int32(value.length);
    for (let i = 0; i < value.length; i++) {
      const unit = value.charCodeAt(i);
      this.byte(unit).byte(unit >>> 8);
    }
    return this;
  }

  digest(): WorldHash {
    return [this.hi >>> 0, this.lo >>> 0];
  }
}

const FLAG_NUMBER = 0;
const FLAG_BOOLEAN = 1;

/**
 * Deterministic hash of the World. Order (ADR-0002): tick, rng, roomId, camera, party (with hp and the
 * hazard state last, ADR-0016), controller,
 * animation, transition and the closed exits (ADR-0018), flags
 * (keys sorted by UTF-16 code units), entities (live ones in ascending id order, columns in
 * `COLUMNS` order).
 * Tombstones and slot positions do not affect the result, so `compact` keeps the hash.
 */
export function hashWorld(world: World): WorldHash {
  const h = new Hasher();
  h.int32(world.tick).int32(world.rng).string(world.roomId);
  // ADR-0009 (M3-2): the camera.
  const cam = world.camera;
  h.int32(cam.x)
    .int32(cam.y)
    .int32(cam.screenX)
    .int32(cam.screenY)
    .int32(cam.fromX)
    .int32(cam.fromY)
    .int32(cam.toX)
    .int32(cam.toY)
    .int32(cam.tick)
    .int32(cam.ticks);

  const p = world.party;
  h.int32(p.members.length);
  for (const member of p.members) {
    h.string(member);
  }
  h.int32(p.activeIndex).int32(p.cooldownTicks).int32(p.entityId).int32(p.spawnX).int32(p.spawnY);
  // ADR-0016 (M2-5): HP per member, then the HP-draining tile being touched.
  h.int32(p.hp.length);
  for (const hp of p.hp) {
    h.int32(hp);
  }
  h.string(p.hazardId).int32(p.hazardTicks);
  // ADR-0018 (M3-1): the spawn the room was entered at.
  h.string(p.spawnId);

  const c = world.controller;
  h.string(c.feelProfileId)
    .int32(c.facing)
    .int32(c.lastGroundedTick)
    .bool(c.jumpedSinceGrounded)
    .int32(c.jumpPressedTick)
    .int32(c.jumpStartTick)
    .bool(c.jumpCut)
    .int32(c.dropThroughUntilTick)
    .int32(c.landingLagUntilTick)
    .int32(c.leftPressedTick)
    .int32(c.rightPressedTick)
    // ADR-0017 (M2-5).
    .int32(c.attackUntilTick)
    // ADR-0019 (M3-2b).
    .bool(c.climbing)
    // ADR-0017 revision (M3-2c).
    .int32(c.attackPressedTick)
    // ADR-0022 (M3-4a).
    .int32(c.hurtUntilTick)
    .int32(c.invulnUntilTick);

  const a = world.animation;
  h.string(a.name).int32(a.frame).int32(a.ticks);

  // ADR-0018 (M3-1): the room change in progress, then the exits closed until the body leaves.
  const tr = world.transition;
  h.string(tr.phase)
    .int32(tr.tick)
    .int32(tr.outTicks)
    .int32(tr.inTicks)
    .string(tr.toRoomId)
    .string(tr.spawnId)
    .string(tr.kind)
    .string(tr.effect);
  // ADR-0025: the active character going down.
  const down = world.down;
  h.int32(down.phase === 'none' ? 0 : down.phase === 'blink' ? 1 : 2).int32(down.since);
  // ADR-0027: the save point to come back to ('' when none).
  h.string(world.respawn?.roomId ?? '').string(world.respawn?.spawnId ?? '');
  // ADR-0028: the game is over.
  h.int32(world.gameOver ? 1 : 0);
  h.int32(world.disarmedExits.length);
  for (const index of world.disarmedExits) {
    h.int32(index);
  }

  const keys = Object.keys(world.flags).sort();
  h.int32(keys.length);
  for (const key of keys) {
    const value = world.flags[key] as number | boolean;
    h.string(key);
    if (typeof value === 'boolean') {
      h.byte(FLAG_BOOLEAN).bool(value);
    } else {
      h.byte(FLAG_NUMBER).int32(value);
    }
  }
  // ADR-0021 (M3-3): the inventory by id, then the event zones the body is in.
  const items = Object.keys(world.inventory).sort();
  h.int32(items.length);
  for (const id of items) {
    h.string(id).int32(world.inventory[id] as number);
  }
  h.int32(world.zonesInside.length);
  for (const index of world.zonesInside) {
    h.int32(index);
  }
  // ADR-0020 (M3-6b): the screens visited, by room id.
  const rooms = Object.keys(world.visited).sort();
  h.int32(rooms.length);
  for (const id of rooms) {
    const cells = world.visited[id] as number[];
    h.string(id).int32(cells.length);
    for (const cell of cells) h.int32(cell);
  }
  // ADR-0022 (M3-4a): the enemies, by id.
  h.int32(world.enemies.length);
  for (const e of world.enemies) {
    h.int32(e.id)
      .string(e.enemyId)
      .string(e.state)
      .int32(e.stateSince)
      .int32(e.hp)
      .int32(e.facing)
      .int32(e.invulnUntilTick)
      .int32(e.stunUntilTick)
      .int32(e.lastSwing)
      .int32(e.hitTick)
      .string(e.anim.name)
      .int32(e.anim.frame)
      .int32(e.anim.ticks);
  }
  // ADR-0022 revision: the effects of beaten enemies, in order, then the next running number.
  h.int32(world.effects.length);
  for (const f of world.effects) {
    h.int32(f.seq).string(f.enemyId).int32(f.x).int32(f.y).int32(f.frame).int32(f.ticks);
  }
  h.int32(world.nextEffectSeq);
  // ADR-0024: what beaten enemies dropped, in order, then the next running number.
  h.int32(world.drops.length);
  for (const d of world.drops) {
    h.int32(d.seq).string(d.itemId).int32(d.x).int32(d.y).int32(d.vy).int32(d.untilTick);
  }
  h.int32(world.nextDropSeq);
  // ADR-0026: projectiles in flight, in order, then the next running number.
  h.int32(world.projectiles.length);
  for (const p of world.projectiles) {
    h.int32(p.seq)
      .string(p.projectileId)
      .int32(p.x)
      .int32(p.y)
      .int32(p.vx)
      .int32(p.vy)
      .int32(p.bornTick)
      .int32(p.untilTick);
  }
  h.int32(world.nextProjectileSeq);

  const store = world.entities;
  h.int32(store.count);
  for (let slot = 0; slot < store.length; slot++) {
    if (store.alive[slot] !== 1) {
      continue;
    }
    for (const key of COLUMNS) {
      if (key !== 'alive') {
        h.int32(store[key][slot] as number);
      }
    }
  }
  return h.digest();
}
