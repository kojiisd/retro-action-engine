// Chiptune-style sounds from data (ADR-0033): simple waves, pitch and volume ramps for effects,
// and step-sequenced tracks for music. The same spec always gives the same samples (the noise is
// a shift register, not a random source).

export type Wave = 'square' | 'triangle' | 'saw' | 'noise';

/** One part of an effect: a wave whose pitch and volume go in a straight line from start to end. */
export interface SfxPart {
  readonly wave: Wave;
  /** Square only: the high part of each cycle, 0 to 1 (0.5 when absent). */
  readonly duty?: number;
  readonly seconds: number;
  /** Hz at the start and the end (noise: how fast the register moves). */
  readonly freq: readonly [number, number];
  /** Volume at the start and the end, 0 to 1. */
  readonly gain: readonly [number, number];
}

/** An effect: its parts one after another. */
export interface SfxSpec {
  readonly parts: readonly SfxPart[];
}

/** One voice of a piece of music. */
export interface TrackSpec {
  readonly wave: Wave;
  readonly duty?: number;
  /** 0 to 1. */
  readonly gain: number;
  /** Seconds each note fades in, and fades out at its end. */
  readonly attack?: number;
  readonly release?: number;
  /** Noise: seconds a hit takes to die away (the whole note when absent). */
  readonly decay?: number;
  /**
   * Notes before the loop and in it: `<pitch>:<steps>` separated by spaces, the pitch a name
   * with an octave (`C4`, `F#3`, `Bb5`), `-` for a rest, or for noise `x` (low) to `x5` (high).
   */
  readonly intro?: string;
  readonly loop: string;
}

export interface MusicSpec {
  readonly bpm: number;
  readonly stepsPerBeat: number;
  readonly tracks: readonly TrackSpec[];
}

export interface SoundSpec {
  readonly sampleRate: number;
  readonly sfx: Readonly<Record<string, SfxSpec>>;
  readonly bgm: Readonly<Record<string, MusicSpec>>;
}

/** Peak level of every sound written: some room below full scale. */
export const PEAK = 0.9;

const NOTE_INDEX: Readonly<Record<string, number>> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

/** Hz of a note name (`A4` = 440, equal temperament). */
export function noteHz(name: string): number {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(name);
  if (m === null) throw new Error(`"${name}" is not a note`);
  const shift = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
  const midi = ((Number(m[3]) + 1) * 12 + (NOTE_INDEX[m[1] as string] as number) + shift) | 0;
  return 440 * 2 ** ((midi - 69) / 12);
}

/** Noise hits `x` to `x5`: how fast the register moves, low to high. */
const NOISE_HZ = [2000, 2000, 4000, 8000, 14000, 22000];

export interface Note {
  /** Hz, or 0 for a rest. */
  readonly hz: number;
  readonly steps: number;
}

/** Reads a note string (see `TrackSpec`). */
export function parseNotes(text: string, noise: boolean): Note[] {
  return text
    .split(/\s+/)
    .filter((t) => t !== '')
    .map((token) => {
      const m = /^([^:]+):(\d+)$/.exec(token);
      if (m === null) throw new Error(`"${token}" is not <pitch>:<steps>`);
      const pitch = m[1] as string;
      const steps = Number(m[2]);
      if (steps <= 0) throw new Error(`"${token}" has no length`);
      if (pitch === '-') return { hz: 0, steps };
      if (noise) {
        const level = /^x(\d?)$/.exec(pitch);
        if (level === null) throw new Error(`"${token}" is not a noise hit (x to x5)`);
        const hz = NOISE_HZ[level[1] === '' ? 0 : Number(level[1])];
        if (hz === undefined) throw new Error(`"${token}" is not a noise hit (x to x5)`);
        return { hz, steps };
      }
      return { hz: noteHz(pitch), steps };
    });
}

/** A wave generator: one sample at a time, keeping its phase across pitch changes. */
class Oscillator {
  private phase = 0;
  /** 15-bit shift register of the noise, and where it is in its period. */
  private lfsr = 1;
  private clock = 0;
  private noiseOut = 1;
  private readonly wave: Wave;
  private readonly sampleRate: number;

  constructor(wave: Wave, sampleRate: number) {
    this.wave = wave;
    this.sampleRate = sampleRate;
  }

  next(hz: number, duty: number): number {
    const dt = hz / this.sampleRate;
    if (this.wave === 'noise') {
      this.clock += dt;
      while (this.clock >= 1) {
        this.clock -= 1;
        const bit = (this.lfsr ^ (this.lfsr >> 1)) & 1;
        this.lfsr = (this.lfsr >> 1) | (bit << 14);
        this.noiseOut = (this.lfsr & 1) === 0 ? 1 : -1;
      }
      return this.noiseOut;
    }
    const p = this.phase;
    this.phase = (p + dt) % 1;
    if (this.wave === 'triangle') return p < 0.5 ? 4 * p - 1 : 3 - 4 * p;
    if (this.wave === 'saw') return 2 * p - 1 - blep(p, dt);
    // Square: a band-limited step at each edge keeps the high notes from buzzing.
    const raw = p < duty ? 1 : -1;
    return raw + blep(p, dt) - blep((p - duty + 1) % 1, dt);
  }
}

/** PolyBLEP: the correction near a step of a naive wave (`t` = phase since the step). */
function blep(t: number, dt: number): number {
  if (dt <= 0) return 0;
  if (t < dt) {
    const x = t / dt;
    return x + x - x * x - 1;
  }
  if (t > 1 - dt) {
    const x = (t - 1) / dt;
    return x * x + x + x + 1;
  }
  return 0;
}

/** Scales the samples so the loudest is at `PEAK` (silence stays silent). */
export function normalize(samples: Float32Array): Float32Array {
  let peak = 0;
  for (const s of samples) peak = Math.max(peak, Math.abs(s));
  if (peak === 0) return samples;
  const k = PEAK / peak;
  return samples.map((s) => s * k);
}

/** The samples of an effect, normalized. */
export function renderSfx(spec: SfxSpec, sampleRate: number): Float32Array {
  const total = spec.parts.reduce((n, p) => n + Math.round(p.seconds * sampleRate), 0);
  const out = new Float32Array(total);
  let at = 0;
  for (const part of spec.parts) {
    const n = Math.round(part.seconds * sampleRate);
    const osc = new Oscillator(part.wave, sampleRate);
    for (let i = 0; i < n; i++) {
      const t = n <= 1 ? 0 : i / (n - 1);
      const hz = part.freq[0] + (part.freq[1] - part.freq[0]) * t;
      const gain = part.gain[0] + (part.gain[1] - part.gain[0]) * t;
      out[at + i] = osc.next(hz, part.duty ?? 0.5) * gain;
    }
    at += n;
  }
  return normalize(out);
}

/** Total steps of a note list. */
const stepsOf = (notes: readonly Note[]) => notes.reduce((n, x) => n + x.steps, 0);

/**
 * The samples of a piece of music, normalized, and where its loop starts and ends (seconds): the
 * intro once, then the loop once; the game plays the loop over and over. Every track's intro and
 * loop must have the same number of steps.
 */
export function renderMusic(
  spec: MusicSpec,
  sampleRate: number,
): { samples: Float32Array; loopStart: number; loopEnd: number } {
  const stepSamples = (60 / spec.bpm / spec.stepsPerBeat) * sampleRate;
  const tracks = spec.tracks.map((t) => {
    const noise = t.wave === 'noise';
    return {
      spec: t,
      intro: parseNotes(t.intro ?? '', noise),
      loop: parseNotes(t.loop, noise),
    };
  });
  const introSteps = stepsOf(tracks[0]?.intro ?? []);
  const loopSteps = stepsOf(tracks[0]?.loop ?? []);
  tracks.forEach((t, i) => {
    if (stepsOf(t.intro) !== introSteps || stepsOf(t.loop) !== loopSteps) {
      throw new Error(
        `track ${i} has ${stepsOf(t.intro)}+${stepsOf(t.loop)} steps, track 0 ${introSteps}+${loopSteps}`,
      );
    }
  });
  const total = Math.round((introSteps + loopSteps) * stepSamples);
  const out = new Float32Array(total);
  for (const track of tracks) {
    const t = track.spec;
    const osc = new Oscillator(t.wave, sampleRate);
    const attack = Math.round((t.attack ?? 0.005) * sampleRate);
    const release = Math.round((t.release ?? 0.01) * sampleRate);
    const decay = t.decay === undefined ? undefined : t.decay * sampleRate;
    let step = 0;
    for (const note of [...track.intro, ...track.loop]) {
      const from = Math.round(step * stepSamples);
      const to = Math.round((step + note.steps) * stepSamples);
      step += note.steps;
      if (note.hz === 0) continue;
      const n = to - from;
      for (let i = 0; i < n; i++) {
        let env = Math.min(1, (i + 1) / Math.max(1, attack), (n - i) / Math.max(1, release));
        if (decay !== undefined) env *= Math.max(0, 1 - i / decay);
        out[from + i] = (out[from + i] as number) + osc.next(note.hz, t.duty ?? 0.5) * env * t.gain;
      }
    }
  }
  return {
    samples: normalize(out),
    loopStart: (introSteps * stepSamples) / sampleRate,
    loopEnd: total / sampleRate,
  };
}

/** 16-bit mono PCM WAV of samples in -1 to 1. */
export function encodeWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const data = samples.length * 2;
  const bytes = new Uint8Array(44 + data);
  const view = new DataView(bytes.buffer);
  const text = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) bytes[at + i] = s.charCodeAt(i);
  };
  text(0, 'RIFF');
  view.setUint32(4, 36 + data, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, data, true);
  samples.forEach((s, i) => {
    const v = Math.max(-1, Math.min(1, s));
    view.setInt16(44 + i * 2, Math.round(v * 32767), true);
  });
  return bytes;
}
