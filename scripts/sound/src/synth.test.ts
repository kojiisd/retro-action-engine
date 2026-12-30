import { describe, expect, it } from 'vitest';
import { encodeWav, noteHz, PEAK, parseNotes, renderMusic, renderSfx } from './synth';

describe('notes', () => {
  it('names pitches in equal temperament from A4 = 440 Hz', () => {
    expect(noteHz('A4')).toBe(440);
    expect(noteHz('A5')).toBe(880);
    expect(noteHz('C4')).toBeCloseTo(261.63, 2);
    expect(noteHz('Bb3')).toBeCloseTo(noteHz('A#3'), 9);
    expect(() => noteHz('H2')).toThrow('"H2" is not a note');
  });

  it('reads notes, rests and noise hits', () => {
    expect(parseNotes('A4:2 -:1', false)).toEqual([
      { hz: 440, steps: 2 },
      { hz: 0, steps: 1 },
    ]);
    expect(parseNotes(' x:1  x3:2 ', true).map((n) => n.steps)).toEqual([1, 2]);
    expect(() => parseNotes('A4', false)).toThrow('is not <pitch>:<steps>');
    expect(() => parseNotes('A4:1', true)).toThrow('is not a noise hit');
  });
});

describe('rendering (ADR-0033)', () => {
  const RATE = 8000;

  it('makes an effect as long as its parts, at the peak level', () => {
    const samples = renderSfx(
      {
        parts: [
          { wave: 'square', seconds: 0.1, freq: [400, 800], gain: [1, 0.5] },
          { wave: 'noise', seconds: 0.05, freq: [4000, 1000], gain: [0.5, 0] },
        ],
      },
      RATE,
    );
    expect(samples.length).toBe(1200);
    expect(Math.max(...samples.map(Math.abs))).toBeCloseTo(PEAK, 6);
  });

  it('gives the same samples every time (no random source)', () => {
    const spec = {
      parts: [
        {
          wave: 'noise' as const,
          seconds: 0.1,
          freq: [3000, 3000] as const,
          gain: [1, 1] as const,
        },
      ],
    };
    expect(renderSfx(spec, RATE)).toEqual(renderSfx(spec, RATE));
  });

  it('puts the loop after the intro, and the end after the loop', () => {
    // 120 bpm, 2 steps a beat: a step is 0.25 s.
    const music = renderMusic(
      {
        bpm: 120,
        stepsPerBeat: 2,
        tracks: [
          { wave: 'square', gain: 0.5, intro: 'C4:2', loop: 'E4:1 -:1 G4:2' },
          { wave: 'noise', gain: 0.3, decay: 0.05, intro: '-:2', loop: 'x:2 x2:2' },
        ],
      },
      RATE,
    );
    expect(music.loopStart).toBe(0.5);
    expect(music.loopEnd).toBe(1.5);
    expect(music.samples.length).toBe(1.5 * RATE);
  });

  it('refuses tracks of different lengths', () => {
    expect(() =>
      renderMusic(
        {
          bpm: 120,
          stepsPerBeat: 2,
          tracks: [
            { wave: 'square', gain: 1, loop: 'C4:4' },
            { wave: 'triangle', gain: 1, loop: 'C3:3' },
          ],
        },
        RATE,
      ),
    ).toThrow('track 1 has 0+3 steps, track 0 0+4');
  });

  it('writes a 16-bit mono PCM WAV', () => {
    const wav = encodeWav(new Float32Array([0, 1, -1, 2]), RATE);
    const view = new DataView(wav.buffer);
    expect(new TextDecoder().decode(wav.slice(0, 4))).toBe('RIFF');
    expect(new TextDecoder().decode(wav.slice(8, 16))).toBe('WAVEfmt ');
    expect(view.getUint32(24, true)).toBe(RATE);
    expect(view.getUint16(34, true)).toBe(16);
    expect(view.getUint32(40, true)).toBe(8);
    expect([0, 1, 2, 3].map((i) => view.getInt16(44 + i * 2, true))).toEqual([
      0, 32767, -32767, 32767,
    ]);
  });
});
