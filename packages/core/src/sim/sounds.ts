import { CONTACT_GROUNDED } from '../collision/move';
import type { PackRuntime } from '../runtime/pack';
import type { World } from '../world/world';
import { flagSet } from './blocking';
import { cameraHoldsSimulation } from './camera';
import type { Notice } from './gimmicks';

/**
 * What happened in a tick that a sound can be played for (ADR-0033), in the order they are
 * reported. The pack's `audio.json` maps them to its sounds; a pack that maps none plays none.
 */
export const SOUND_EVENTS = [
  'jump',
  'land',
  'attack',
  'enemyHit',
  'enemyDefeat',
  'shoot',
  'hurt',
  'heal',
  'pickup',
  'break',
  'press',
  'save',
  'door',
  'warp',
  'partySwitch',
  'down',
  'gameOver',
] as const;
export type SoundEvent = (typeof SOUND_EVENTS)[number];

/** Sounds of the app's own screens (ADR-0033): the menus, the title and the settings. */
export const UI_SOUND_EVENTS = ['menuMove', 'menuConfirm', 'menuCancel'] as const;
export type UiSoundEvent = (typeof UI_SOUND_EVENTS)[number];

/** What the systems did in a tick that leaves no trace in the World afterwards. */
export interface TickFacts {
  /** `combat`: an enemy took a hit and is still there. */
  hit: boolean;
  /** `combat`: an enemy was beaten. */
  defeated: boolean;
  /** `hp`: the active character went down (it may be back at the entrance already). */
  down: boolean;
}

export const noFacts = (): TickFacts => ({ hit: false, defeated: false, down: false });

/**
 * The World as it was before a tick, as far as the sounds need it. Read only by
 * `soundsAfter`; never kept past the tick.
 */
export interface SoundProbe {
  readonly tick: number;
  /** The systems run this tick (not a room change, a fall, a screen-flip hold, a game over). */
  readonly playing: boolean;
  readonly roomId: string;
  readonly entityId: number;
  readonly grounded: boolean;
  readonly attackUntilTick: number;
  readonly invulnUntilTick: number;
  readonly activeIndex: number;
  readonly hp: readonly number[];
  readonly gameOver: boolean;
  readonly projectileSeq: number;
  /** Flags of the room's `breakable` and `switch` gimmicks that were set. */
  readonly gimmicksSet: readonly boolean[];
}

function groundedOf(world: World): boolean {
  const s = world.entities;
  if (world.party.members.length === 0) return false;
  return ((s.contact[s.slotOf(world.party.entityId)] as number) & CONTACT_GROUNDED) !== 0;
}

function gimmickFlags(world: World, runtime: PackRuntime): boolean[] {
  const gimmicks = runtime.rooms[world.roomId]?.gimmicks ?? [];
  return gimmicks.map((g) => flagSet(world, g.flag));
}

/** Reads what the sounds of the coming tick compare against. */
export function soundProbe(world: World, runtime: PackRuntime): SoundProbe {
  const playing =
    world.transition.phase === 'none' &&
    !world.gameOver &&
    world.down.phase === 'none' &&
    !cameraHoldsSimulation(world, runtime);
  return {
    tick: world.tick,
    playing,
    roomId: world.roomId,
    entityId: world.party.entityId,
    grounded: groundedOf(world),
    attackUntilTick: world.controller.attackUntilTick,
    invulnUntilTick: world.controller.invulnUntilTick,
    activeIndex: world.party.activeIndex,
    hp: [...world.party.hp],
    gameOver: world.gameOver,
    projectileSeq: world.nextProjectileSeq,
    gimmicksSet: gimmickFlags(world, runtime),
  };
}

/**
 * The sound events of the tick just run (ADR-0033): the World compared with `before`, the
 * tick's notices and what `combat` did. Each event at most once, in `SOUND_EVENTS` order. Reads
 * the World and never writes to it, so the simulation is the same with or without sound.
 */
export function soundsAfter(
  before: SoundProbe,
  world: World,
  runtime: PackRuntime,
  notices: readonly Notice[],
  facts: TickFacts,
): SoundEvent[] {
  const found = new Set<SoundEvent>();
  if (!before.gameOver && world.gameOver) found.add('gameOver');
  // A tick of a room change, a fall or a hold runs no other system.
  if (before.playing && world.party.members.length > 0) {
    const t = before.tick;
    const c = world.controller;
    const sameRoom = world.roomId === before.roomId;
    const wentDown = facts.down;

    if (c.jumpStartTick === t) found.add('jump');
    if (
      sameRoom &&
      !before.grounded &&
      groundedOf(world) &&
      !c.climbing &&
      world.party.entityId === before.entityId
    ) {
      found.add('land');
    }
    if (c.attackUntilTick !== before.attackUntilTick && c.attackUntilTick > t) found.add('attack');
    if (facts.hit) found.add('enemyHit');
    if (facts.defeated) found.add('enemyDefeat');
    if (world.nextProjectileSeq > before.projectileSeq) found.add('shoot');
    if (c.invulnUntilTick !== before.invulnUntilTick && c.invulnUntilTick > t) found.add('hurt');
    if (!wentDown && world.party.hp.some((hp, i) => hp > (before.hp[i] ?? hp))) found.add('heal');
    for (const n of notices) {
      if (n.kind === 'pickup') found.add('pickup');
      else if (n.kind === 'savePoint') found.add('save');
    }
    if (sameRoom) {
      const gimmicks = runtime.rooms[world.roomId]?.gimmicks ?? [];
      gimmicks.forEach((g, i) => {
        if (before.gimmicksSet[i] === true || !flagSet(world, g.flag)) return;
        if (g.type === 'breakable') found.add('break');
        else if (g.type === 'switch') found.add('press');
      });
    }
    // A room change begun this tick: through a door, or a warp (also an item's, ADR-0030).
    if (world.transition.phase !== 'none') {
      if (world.transition.kind === 'door') found.add('door');
      else if (world.transition.kind === 'warp') found.add('warp');
    }
    if (wentDown) found.add('down');
    else if (world.party.activeIndex !== before.activeIndex) found.add('partySwitch');
  }
  return SOUND_EVENTS.filter((e) => found.has(e));
}
