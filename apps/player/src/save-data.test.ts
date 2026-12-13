import { createWorld, progressOf, savePointSpawnId } from '@retro-action-engine/core';
import type { LoadedRuntime } from '@retro-action-engine/pack';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  makeSave,
  playtimeText,
  readSlot,
  type SaveData,
  saveKey,
  slotsOf,
  startOf,
} from './save-data';
import { loadSamplePack } from './test-support';

let runtime: LoadedRuntime;
beforeAll(async () => {
  runtime = await loadSamplePack();
});

/** A save of a game just started at the hub's save point. */
function sampleSave(slot: 1 | 2 | 3 | 'auto' = 1): SaveData {
  const save = runtime.rooms.hub?.gimmicks?.find((g) => g.type === 'savePoint');
  if (save === undefined) throw new Error('no save point in the hub');
  const where = { roomId: 'hub', spawnId: savePointSpawnId(save.objectId) };
  const world = createWorld(runtime, {
    ...where,
    seed: 1,
    feelProfile: runtime.feelDefault as string,
  });
  world.inventory = { pickaxe: 1 };
  world.flags = { 'cellar-gate-open': true };
  return makeSave(runtime, progressOf(world), where, slot, 3600 * 75, '2026-12-13T00:00:00.000Z');
}

describe('saves (ADR-0027)', () => {
  it('has the slots and keys of the pack: 1 to 3, then auto', () => {
    expect(slotsOf(runtime)).toEqual([1, 2, 3, 'auto']);
    expect(saveKey(runtime.id, 2)).toBe(`save:${runtime.id}:2`);
    expect(slotsOf({ ...runtime, rules: { ...runtime.rules, save: undefined } })).toEqual([]);
  });

  it('reads back a save it made, through JSON, and starts a game from it', () => {
    const save = sampleSave();
    const stored = JSON.parse(JSON.stringify(save));
    const content = readSlot(stored, runtime, 1);
    expect(content).toEqual({ kind: 'ok', save });
    const world = createWorld(runtime, startOf(runtime, save, 1, runtime.feelDefault as string));
    expect(world.inventory).toEqual({ pickaxe: 1 });
    expect(world.flags['cellar-gate-open']).toBe(true);
    expect(world.roomId).toBe('hub');
  });

  it('tells empty from unusable: broken, another pack, another version, a place not in the pack', () => {
    const save = sampleSave();
    expect(readSlot(undefined, runtime, 1)).toEqual({ kind: 'empty' });
    expect(readSlot('junk', runtime, 1)).toMatchObject({ kind: 'unusable', reason: 'broken' });
    expect(readSlot({ ...save, packId: 'other' }, runtime, 1)).toMatchObject({
      reason: 'another pack',
    });
    expect(readSlot({ ...save, packVersion: '9.0.0' }, runtime, 1)).toMatchObject({
      reason: 'version',
    });
    expect(readSlot({ ...save, spawnId: 'nowhere' }, runtime, 1)).toMatchObject({
      reason: 'broken',
    });
    expect(
      readSlot({ ...save, progress: { ...save.progress, hp: [1] } }, runtime, 1),
    ).toMatchObject({ reason: 'broken' });
    // Kept under another slot's key: not this slot's save.
    expect(readSlot(save, runtime, 2)).toMatchObject({ kind: 'unusable' });
  });

  it('shows play time as h:mm', () => {
    expect(playtimeText(0)).toBe('0:00');
    expect(playtimeText(3600 * 75)).toBe('1:15');
    expect(playtimeText(3600 * 60 * 12 + 3599)).toBe('12:00');
  });
});
