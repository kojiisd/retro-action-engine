// The rise bound of a hop off a ladder (ADR-0029, A-3c1, "はしご"), measured with core's `step`.
import {
  actionMask,
  type CharacterDef,
  createWorld,
  FX_ONE,
  step,
} from '@retro-action-engine/core';
import { describe, expect, it } from 'vitest';
import { measureHopBound } from './probe';
import { worldRuntime } from './test-support';

const ROWS = ['....', '..H.', '..H.', '####'];

function hopBound(feel: Record<string, number>, profile = 'retro') {
  const pack = worldRuntime(
    { room: { rows: ROWS, spawns: { start: [1, 2] } } },
    { base: { feel } },
  );
  return measureHopBound(pack, pack.characters.walker as CharacterDef, profile);
}

describe('measureHopBound', () => {
  it('is undefined for a character that cannot hold a ladder', () => {
    expect(hopBound({})).toBeUndefined();
    expect(hopBound({ climbSpeed: 0, climbJumpVelocity: 2 * FX_ONE })).toBeUndefined();
  });

  it('measures the hop: 2 px a tick less 0.25 px each tick after it (retro)', () => {
    // The hop tick moves 2 px; then 1.75, 1.5, ... 0.25: 9 px in all.
    expect(hopBound({ climbSpeed: FX_ONE, climbJumpVelocity: 2 * FX_ONE })).toBe(9 * FX_ONE);
  });

  it('grows with the hop speed, and a hop of 0 does not rise', () => {
    const slow = hopBound({ climbSpeed: FX_ONE, climbJumpVelocity: 2 * FX_ONE }) as number;
    const fast = hopBound({ climbSpeed: FX_ONE, climbJumpVelocity: 4 * FX_ONE }) as number;
    expect(fast).toBeGreaterThan(slow);
    expect(hopBound({ climbSpeed: FX_ONE })).toBe(0);
  });

  it('has no bound when the climb passes a tile in one tick', () => {
    expect(hopBound({ climbSpeed: 16 * FX_ONE, climbJumpVelocity: 2 * FX_ONE })).toBe(
      Number.POSITIVE_INFINITY,
    );
  });

  it('gives a finite bound with the jump cut of the modern profile', () => {
    const bound = hopBound({ climbSpeed: FX_ONE, climbJumpVelocity: 4 * FX_ONE }, 'modern');
    expect(bound).toBeGreaterThan(0);
    expect(Number.isFinite(bound)).toBe(true);
  });

  it('is above the full hold when letting go early goes higher', () => {
    // As for jumps (rise-bound.test.ts): weak gravity near the apex, and a mild cut.
    const feel = {
      climbSpeed: FX_ONE,
      climbJumpVelocity: 4 * FX_ONE,
      jumpCutScale: 0.95,
      minJumpTicks: 0,
      apexThreshold: 1,
      apexGravityScale: 0.1,
    };
    const rows = Array.from({ length: 40 }, (_, r) =>
      r === 39 ? '####' : r >= 30 ? '..H.' : '....',
    );
    const pack = worldRuntime({ room: { rows, spawns: { start: [2, 38] } } }, { base: { feel } });
    const walker = pack.characters.walker as CharacterDef;
    // The hop held to the end, run with core directly.
    const world = createWorld(pack, {
      roomId: 'room',
      spawnId: 'start',
      seed: 1,
      feelProfile: 'modern',
    });
    const up = actionMask('up');
    const jump = actionMask('jump');
    step(world, { held: up, pressed: up, released: 0 }, pack);
    const s = world.entities;
    const from = s.y[0] as number;
    let highest = from;
    step(world, { held: jump, pressed: jump, released: up }, pack);
    for (let t = 0; t < 600 && (s.vy[0] as number) < 0; t++) {
      highest = Math.min(highest, s.y[0] as number);
      step(world, { held: jump, pressed: 0, released: 0 }, pack);
    }
    highest = Math.min(highest, s.y[0] as number);
    expect(measureHopBound(pack, walker, 'modern')).toBeGreaterThan(from - highest);
  });
});
