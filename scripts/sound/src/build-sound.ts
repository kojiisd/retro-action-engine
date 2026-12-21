// Writes a pack's sounds from a spec of waves and notes (ADR-0033): one WAV per effect and per
// piece of music, and each music's loop points in audio.json. The spec is the source; the WAV
// files are what the pack ships. Run by hand after changing the spec:
//
//   node scripts/sound/src/build-sound.ts --spec scripts/sound/sample.json \
//     --out packs/sample/audio --audio packs/sample/data/audio.json
//   pnpm format   # audio.json in the repository's JSON style
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { encodeWav, renderMusic, renderSfx, type SoundSpec } from './synth.ts';

const { values } = parseArgs({
  options: {
    spec: { type: 'string' },
    out: { type: 'string' },
    audio: { type: 'string' },
  },
});
if (values.spec === undefined || values.out === undefined || values.audio === undefined) {
  throw new Error('usage: build-sound.ts --spec <spec.json> --out <dir> --audio <audio.json>');
}
const spec = JSON.parse(readFileSync(values.spec, 'utf8')) as SoundSpec;
const out = resolve(values.out);
mkdirSync(join(out, 'sfx'), { recursive: true });
mkdirSync(join(out, 'bgm'), { recursive: true });
const rate = spec.sampleRate;

for (const [key, sfx] of Object.entries(spec.sfx)) {
  const samples = renderSfx(sfx, rate);
  writeFileSync(join(out, 'sfx', `${key}.wav`), encodeWav(samples, rate));
  console.log(`sfx ${key}: ${(samples.length / rate).toFixed(2)} s`);
}

const audioPath = resolve(values.audio);
const audio = JSON.parse(readFileSync(audioPath, 'utf8'));
for (const [key, music] of Object.entries(spec.bgm)) {
  const { samples, loopStart, loopEnd } = renderMusic(music, rate);
  writeFileSync(join(out, 'bgm', `${key}.wav`), encodeWav(samples, rate));
  const entry = audio.bgm?.[key];
  if (entry === undefined) throw new Error(`audio.json has no bgm "${key}"`);
  // Down to the millisecond, inside the file: under a millisecond off is not heard.
  entry.loopStart = Math.floor(loopStart * 1000) / 1000;
  entry.loopEnd = Math.floor(loopEnd * 1000) / 1000;
  console.log(`bgm ${key}: ${loopEnd.toFixed(2)} s, loop from ${loopStart.toFixed(3)} s`);
}
writeFileSync(audioPath, `${JSON.stringify(audio, null, 2)}\n`);
