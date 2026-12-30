import type { AudioDef, MusicDef, RoomData, SoundDef } from '@retro-action-engine/core';
import type { IssueList } from './errors';
import type { AudioJson } from './schema/data';

/** Pack path of a sound file to its URL, or undefined when the path is not allowed. */
type Locate = (relative: string, where: ReadonlyArray<PropertyKey>) => string | undefined;

/**
 * Checks `audio.json` (ADR-0033) against itself and the rooms: the events name defined effects,
 * a music's loop is inside it, and each room's `bgm` is defined. Returns it with the file paths
 * made URLs.
 */
export function readAudio(
  audio: AudioJson,
  file: string,
  rooms: Readonly<Record<string, RoomData>>,
  roomFileOf: (roomId: string) => string,
  issues: IssueList,
  locate: Locate,
): AudioDef {
  const sources = (src: readonly string[], where: ReadonlyArray<PropertyKey>) =>
    src.flatMap((s, i) => {
      const url = locate(s, [...where, 'src', i]);
      return url === undefined ? [] : [url];
    });
  const sfx: Record<string, SoundDef> = {};
  for (const [key, def] of Object.entries(audio.sfx)) {
    sfx[key] = { ...def, src: sources(def.src, ['sfx', key]) };
  }
  const bgm: Record<string, MusicDef> = {};
  for (const [key, def] of Object.entries(audio.bgm)) {
    if (def.loopStart !== undefined && def.loopEnd !== undefined && def.loopEnd <= def.loopStart) {
      issues.error(file, ['bgm', key, 'loopEnd'], 'loopEnd must come after loopStart');
    }
    bgm[key] = { ...def, src: sources(def.src, ['bgm', key]) };
  }
  const events: Record<string, string> = {};
  for (const [event, key] of Object.entries(audio.events)) {
    if (key === undefined) continue;
    if (sfx[key] === undefined) {
      issues.error(file, ['events', event], `sound effect "${key}" is not defined`);
    }
    events[event] = key;
  }
  for (const room of Object.values(rooms)) {
    if (room.bgm !== undefined && bgm[room.bgm] === undefined) {
      issues.error(roomFileOf(room.id), ['properties'], `bgm "${room.bgm}" is not defined`);
    }
  }
  return { sfx, bgm, events };
}
