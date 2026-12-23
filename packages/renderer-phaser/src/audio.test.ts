import type { AudioDef, MusicDef } from '@retro-action-engine/core';
import { describe, expect, it } from 'vitest';
import { AudioDirector, type SoundBackend, volumeGain } from './audio';

// Fictional sounds: two effects, two pieces of music.
const AUDIO: AudioDef = {
  sfx: { hop: { src: ['hop.wav'], volume: 0.5 }, tick: { src: ['tick.wav'] } },
  bgm: {
    calm: { src: ['calm.wav'], loopStart: 2 },
    dark: { src: ['dark.wav'], volume: 0.5 },
  },
  events: { jump: 'hop', land: 'hop', menuMove: 'tick' },
};
const FULL = { master: 1, bgm: 1, sfx: 1 };

/** A backend that records what it is asked, and is locked until `unlock()`. */
class FakeSound implements SoundBackend {
  locked = true;
  readonly log: string[] = [];
  private waiting: Array<() => void> = [];
  onUnlocked(f: () => void): void {
    this.waiting.push(f);
  }
  unlock(): void {
    this.locked = false;
    const fs = this.waiting;
    this.waiting = [];
    for (const f of fs) f();
  }
  setMaster(gain: number): void {
    this.log.push(`master ${gain}`);
  }
  playSfx(key: string, gain: number): void {
    this.log.push(`sfx ${key} ${gain}`);
  }
  playBgm(key: string, music: MusicDef, gain: number): void {
    this.log.push(`bgm ${key} ${gain} loop ${music.loopStart ?? 0}`);
  }
  setBgmGain(gain: number): void {
    this.log.push(`bgm gain ${gain}`);
  }
  stopBgm(): void {
    this.log.push('stop');
  }
}

describe('AudioDirector (ADR-0033)', () => {
  it('keeps the music asked for before the unlock, and starts it on UNLOCKED', () => {
    const sound = new FakeSound();
    const director = new AudioDirector(AUDIO, sound);
    director.frame({ events: ['jump'], music: 'calm', volumes: FULL });
    director.frame({ events: [], music: 'calm', volumes: FULL });
    // Locked: nothing but the master volume; the effect is dropped.
    expect(sound.log).toEqual(['master 1']);
    sound.unlock();
    expect(sound.log).toEqual(['master 1', 'stop', 'bgm calm 1 loop 2']);
  });

  it('starts the music asked for last when the unlock comes after a room change', () => {
    const sound = new FakeSound();
    const director = new AudioDirector(AUDIO, sound);
    director.frame({ events: [], music: 'calm', volumes: FULL });
    director.frame({ events: [], music: 'dark', volumes: FULL });
    sound.unlock();
    expect(sound.log.filter((l) => l.startsWith('bgm'))).toEqual(['bgm dark 0.5 loop 0']);
  });

  it('plays each effect once a frame, with the sound and setting volumes', () => {
    const sound = new FakeSound();
    sound.unlock();
    const director = new AudioDirector(AUDIO, sound);
    director.frame({
      events: ['jump', 'land', 'menuMove', 'attack'],
      music: null,
      volumes: { master: 1, bgm: 1, sfx: 0.5 },
    });
    expect(sound.log.filter((l) => l.startsWith('sfx'))).toEqual(['sfx hop 0.25', 'sfx tick 0.5']);
  });

  it('plays nothing at volume 0', () => {
    const sound = new FakeSound();
    sound.unlock();
    const director = new AudioDirector(AUDIO, sound);
    director.frame({ events: ['jump'], music: null, volumes: { master: 1, bgm: 1, sfx: 0 } });
    expect(sound.log.filter((l) => l.startsWith('sfx'))).toEqual([]);
  });

  it('changes the music with the room, keeps it in a room with the same, and stops it', () => {
    const sound = new FakeSound();
    sound.unlock();
    const director = new AudioDirector(AUDIO, sound);
    director.frame({ events: [], music: 'calm', volumes: FULL });
    director.frame({ events: [], music: 'calm', volumes: FULL });
    director.frame({ events: [], music: 'dark', volumes: FULL });
    director.frame({ events: [], music: null, volumes: FULL });
    director.frame({ events: [], music: 'unknown', volumes: FULL });
    expect(sound.log.filter((l) => l !== 'master 1')).toEqual([
      'stop',
      'bgm calm 1 loop 2',
      'stop',
      'bgm dark 0.5 loop 0',
      'stop',
    ]);
  });

  it('follows the volume settings without starting the music again', () => {
    const sound = new FakeSound();
    sound.unlock();
    const director = new AudioDirector(AUDIO, sound);
    director.frame({ events: [], music: 'calm', volumes: FULL });
    director.frame({ events: [], music: 'calm', volumes: { master: 0.25, bgm: 0.5, sfx: 1 } });
    expect(sound.log).toEqual([
      'master 1',
      'stop',
      'bgm calm 1 loop 2',
      'master 0.25',
      'bgm gain 0.5',
    ]);
  });
});

describe('volumeGain', () => {
  it('is 0 at step 0, 1 at the top, and squared between', () => {
    expect(volumeGain(0, 10)).toBe(0);
    expect(volumeGain(10, 10)).toBe(1);
    expect(volumeGain(5, 10)).toBe(0.25);
    expect(volumeGain(12, 10)).toBe(1);
  });
});
