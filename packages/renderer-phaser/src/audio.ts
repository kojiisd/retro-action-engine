import type { AudioDef, MusicDef } from '@retro-action-engine/core';

/** Gains from the settings (ADR-0033), each 0 to 1. */
export interface Volumes {
  readonly master: number;
  readonly bgm: number;
  readonly sfx: number;
}

/**
 * Where the sounds go. The Phaser one plays them through Web Audio; tests use a fake. Keys are
 * the `audio.json` keys.
 */
export interface SoundBackend {
  /** The browser has not let sound start yet (no tap, click or key so far). */
  readonly locked: boolean;
  /** `f` runs once, when sound is allowed. */
  onUnlocked(f: () => void): void;
  setMaster(gain: number): void;
  playSfx(key: string, gain: number): void;
  /** Starts a music from its start, over and over with its loop. Stops the one playing. */
  playBgm(key: string, music: MusicDef, gain: number): void;
  setBgmGain(gain: number): void;
  stopBgm(): void;
}

/** What the sounds of one display frame depend on. */
export interface AudioFrame {
  /** Engine and app sound events of the frame (`SoundEvent`, `UiSoundEvent`), in order. */
  readonly events: readonly string[];
  /** The music to play (an `audio.json` `bgm` key), or null for silence. */
  readonly music: string | null;
  readonly volumes: Volumes;
}

/**
 * The sounds of the game (ADR-0033): each frame, the effect of each event (once per frame, as
 * `audio.json` maps it), and the music asked for. Before the browser lets sound start, effects
 * are dropped and the music asked for waits: it starts once sound is allowed.
 */
export class AudioDirector {
  private playing: string | null = null;
  private wanted: string | null = null;
  private bgmGain = -1;
  private master = -1;
  private volumes: Volumes = { master: 1, bgm: 1, sfx: 1 };
  private waiting = false;

  constructor(
    private readonly audio: AudioDef,
    private readonly backend: SoundBackend,
  ) {}

  frame(input: AudioFrame): void {
    this.volumes = input.volumes;
    this.wanted =
      input.music !== null && this.audio.bgm[input.music] !== undefined ? input.music : null;
    if (input.volumes.master !== this.master) {
      this.master = input.volumes.master;
      this.backend.setMaster(this.master);
    }
    if (this.backend.locked) {
      if (!this.waiting) {
        this.waiting = true;
        this.backend.onUnlocked(() => {
          this.waiting = false;
          this.updateMusic();
        });
      }
      return;
    }
    this.updateMusic();
    const played = new Set<string>();
    for (const event of input.events) {
      const key = this.audio.events[event];
      if (key === undefined || played.has(key)) continue;
      played.add(key);
      const gain = input.volumes.sfx * (this.audio.sfx[key]?.volume ?? 1);
      if (gain > 0) this.backend.playSfx(key, gain);
    }
  }

  /** The music now: the one asked for, at the current volume. */
  private updateMusic(): void {
    const key = this.wanted;
    if (key !== this.playing) {
      this.backend.stopBgm();
      this.playing = key;
      this.bgmGain = -1;
      if (key === null) return;
      const music = this.audio.bgm[key] as MusicDef;
      this.bgmGain = this.musicGain(key);
      this.backend.playBgm(key, music, this.bgmGain);
      return;
    }
    if (key === null) return;
    const gain = this.musicGain(key);
    if (gain !== this.bgmGain) {
      this.bgmGain = gain;
      this.backend.setBgmGain(gain);
    }
  }

  private musicGain(key: string): number {
    return this.volumes.bgm * (this.audio.bgm[key]?.volume ?? 1);
  }
}

/** Texture-like keys of the sounds in Phaser's audio cache. */
export const sfxCacheKey = (key: string) => `sfx:${key}`;
export const bgmCacheKey = (key: string) => `bgm:${key}`;

/**
 * The gain of a volume level of the settings (0 to `levels`): squared, so the levels sound about
 * even. 0 is silence.
 */
export function volumeGain(level: number, levels: number): number {
  const x = Math.min(Math.max(level, 0), levels) / levels;
  return x * x;
}
