import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { encodeWav, renderMusic, renderSfx, type SoundSpec } from './synth';

// The sample pack's sounds are written from scripts/sound/sample.json (ADR-0033): the files in
// the pack must be what the spec gives, so the spec stays the source. After changing it, run
// build-sound.ts (its header) and commit the files it writes.
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const spec = JSON.parse(readFileSync(join(ROOT, 'scripts/sound/sample.json'), 'utf8')) as SoundSpec;
const audio = JSON.parse(readFileSync(join(ROOT, 'packs/sample/data/audio.json'), 'utf8')) as {
  bgm: Record<string, { loopStart: number; loopEnd: number }>;
};
const file = (path: string) => new Uint8Array(readFileSync(join(ROOT, 'packs/sample/audio', path)));

describe('the sample pack sounds', () => {
  it.each(Object.keys(spec.sfx))('effect %s is up to date', (key) => {
    const wav = encodeWav(
      renderSfx(spec.sfx[key] as SoundSpec['sfx'][string], spec.sampleRate),
      spec.sampleRate,
    );
    expect(file(`sfx/${key}.wav`)).toEqual(wav);
  });

  it.each(Object.keys(spec.bgm))('music %s is up to date, with its loop in audio.json', (key) => {
    const music = renderMusic(spec.bgm[key] as SoundSpec['bgm'][string], spec.sampleRate);
    expect(file(`bgm/${key}.wav`)).toEqual(encodeWav(music.samples, spec.sampleRate));
    expect(audio.bgm[key]?.loopStart).toBe(Math.floor(music.loopStart * 1000) / 1000);
    expect(audio.bgm[key]?.loopEnd).toBe(Math.floor(music.loopEnd * 1000) / 1000);
  });
});
