import { createWorld, type PackRuntime, type Progress } from '@retro-action-engine/core';
import { satisfiesRange } from '@retro-action-engine/pack';

/**
 * Saves (ADR-0027, ADR-0011): what is kept in the browser, how it is made from the World, and
 * whether a kept one can be loaded by this pack. Pure: the caller does the storing.
 */

export type SlotId = 1 | 2 | 3 | 'auto';

export interface SaveData {
  readonly saveVersion: 1;
  readonly packId: string;
  readonly packVersion: string;
  readonly slot: SlotId;
  /** ISO 8601, for display only (core never sees it). */
  readonly savedAt: string;
  readonly playtimeTicks: number;
  readonly roomId: string;
  readonly spawnId: string;
  readonly progress: Progress;
}

/** What a slot holds, as far as this pack is concerned. */
export type SlotContent =
  | { readonly kind: 'empty' }
  | { readonly kind: 'ok'; readonly save: SaveData }
  /** There, but this pack cannot load it (broken, another pack, outside `saveCompat`). */
  | { readonly kind: 'unusable'; readonly reason: string };

export const saveKey = (packId: string, slot: SlotId): string => `save:${packId}:${slot}`;

/** The slots of a pack: the manual ones (`rules.save.slots`), then the autosave. */
export function slotsOf(runtime: PackRuntime): SlotId[] {
  const n = runtime.rules.save?.slots ?? 0;
  const manual = ([1, 2, 3] as const).slice(0, n);
  return n === 0 ? [] : [...manual, 'auto'];
}

/** A save of a game's `progress`, starting at `where` (a save point's spawn, or a room's entrance). */
export function makeSave(
  runtime: PackRuntime,
  progress: Progress,
  where: { readonly roomId: string; readonly spawnId: string },
  slot: SlotId,
  playtimeTicks: number,
  savedAt: string,
): SaveData {
  return {
    saveVersion: 1,
    packId: runtime.id,
    packVersion: runtime.version,
    slot,
    savedAt,
    playtimeTicks,
    roomId: where.roomId,
    spawnId: where.spawnId,
    progress,
  };
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * What a stored value is for this pack. Anything that is not a whole save this pack can start
 * from is `unusable` (it is kept as it is; the slot can be saved over).
 */
export function readSlot(raw: unknown, runtime: PackRuntime, slot: SlotId): SlotContent {
  if (raw === undefined || raw === null) return { kind: 'empty' };
  if (!isRecord(raw) || raw.saveVersion !== 1) return { kind: 'unusable', reason: 'broken' };
  if (raw.packId !== runtime.id) return { kind: 'unusable', reason: 'another pack' };
  if (
    typeof raw.packVersion !== 'string' ||
    !satisfiesRange(raw.packVersion, runtime.saveCompat ?? '')
  ) {
    return { kind: 'unusable', reason: 'version' };
  }
  const shape =
    raw.slot === slot &&
    typeof raw.savedAt === 'string' &&
    Number.isInteger(raw.playtimeTicks) &&
    (raw.playtimeTicks as number) >= 0 &&
    typeof raw.roomId === 'string' &&
    typeof raw.spawnId === 'string' &&
    isRecord(raw.progress) &&
    Array.isArray(raw.progress.hp) &&
    isRecord(raw.progress.inventory) &&
    isRecord(raw.progress.flags) &&
    isRecord(raw.progress.visited);
  if (!shape) return { kind: 'unusable', reason: 'broken' };
  const save = raw as unknown as SaveData;
  // Start it once: the room, the spawn and the progress must fit this pack.
  try {
    createWorld(runtime, startOf(runtime, save, 0, runtime.feelDefault ?? ''));
  } catch {
    return { kind: 'unusable', reason: 'broken' };
  }
  return { kind: 'ok', save };
}

/** The start of a game from a save. */
export function startOf(runtime: PackRuntime, save: SaveData, seed: number, feelProfile: string) {
  return {
    roomId: save.roomId,
    spawnId: save.spawnId,
    party: runtime.rules.party.members,
    seed,
    feelProfile,
    progress: save.progress,
  };
}

/** Play time as `h:mm` (60 ticks a second). */
export function playtimeText(ticks: number): string {
  const minutes = Math.floor(ticks / 3600);
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
}
