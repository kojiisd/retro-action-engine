import type { MusicDef } from '@retro-action-engine/core';
import * as Phaser from 'phaser';
import { bgmCacheKey, type SoundBackend, sfxCacheKey } from './audio';

/**
 * Sounds through Phaser's Web Audio manager (ADR-0033). Effects are Phaser sounds; music is an
 * `AudioBufferSourceNode` of its own on the manager's context, because Phaser's sounds have no
 * loop points. Both go through the manager's master volume. Phaser starts the context on the
 * first touch, click or key on the page (`unlock`); the page being hidden suspends it.
 */
export class PhaserSound implements SoundBackend {
  private music: { source: AudioBufferSourceNode; gain: GainNode } | undefined;
  private readonly onVisibility: () => void;

  constructor(
    private readonly manager: Phaser.Sound.WebAudioSoundManager,
    private readonly cache: Phaser.Cache.BaseCache,
    private readonly doc: Document,
  ) {
    // Hidden: no sound at all, the music where it was (ADR-0010).
    this.onVisibility = () => {
      if (this.manager.locked) return;
      if (doc.visibilityState === 'hidden') void this.manager.context.suspend();
      else void this.manager.context.resume();
    };
    doc.addEventListener('visibilitychange', this.onVisibility);
  }

  get locked(): boolean {
    return this.manager.locked;
  }

  onUnlocked(f: () => void): void {
    this.manager.once(Phaser.Sound.Events.UNLOCKED, f);
  }

  setMaster(gain: number): void {
    this.manager.setVolume(gain);
  }

  playSfx(key: string, gain: number): void {
    const cacheKey = sfxCacheKey(key);
    if (!this.cache.exists(cacheKey)) return;
    this.manager.play(cacheKey, { volume: gain });
  }

  playBgm(key: string, music: MusicDef, gain: number): void {
    this.stopBgm();
    const buffer = this.cache.get(bgmCacheKey(key)) as AudioBuffer | undefined;
    if (buffer === undefined) return;
    const context = this.manager.context;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.loopStart = music.loopStart ?? 0;
    // 0 is the end of the buffer.
    source.loopEnd = music.loopEnd ?? 0;
    const node = context.createGain();
    node.gain.value = gain;
    source.connect(node);
    node.connect(this.manager.destination);
    source.start();
    this.music = { source, gain: node };
  }

  setBgmGain(gain: number): void {
    if (this.music !== undefined) this.music.gain.gain.value = gain;
  }

  stopBgm(): void {
    if (this.music === undefined) return;
    this.music.source.stop();
    this.music.source.disconnect();
    this.music.gain.disconnect();
    this.music = undefined;
  }

  destroy(): void {
    this.stopBgm();
    this.doc.removeEventListener('visibilitychange', this.onVisibility);
  }
}
