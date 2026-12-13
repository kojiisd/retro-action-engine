import { expect, type Page, test } from '@playwright/test';
import {
  createWorld,
  type InputFrame,
  Recorder,
  runReplayHeadless,
  type StartState,
  script,
  step,
} from '@retro-action-engine/core';
import type { ReplayResult } from '../src/engine-hooks';
import { loadSamplePack } from '../src/test-support';
import { startGame } from './menus';
import { decodePng } from './png';

// HP in the browser (M2-5, ADR-0016): the explorer stays in the water until its HP runs out,
// the diver takes over in place, the HUD cells show it, and the hashes still match Node.

/** The full color of the HP gauge in the renderer (renderer-phaser game.ts). */
const FULL = [0xff, 0x6b, 0x6b] as const;

async function open(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await expect(page.locator('body')).toHaveAttribute('data-state', 'ready', { timeout: 20_000 });
  await page.waitForFunction(() => window.__engine !== undefined);
  await startGame(page);
  return errors;
}

/** Pixels of the canvas close to `rgb` (the canvas is scaled with whole pixels). */
async function countColor(page: Page, rgb: readonly [number, number, number]): Promise<number> {
  const { rgba } = decodePng(await page.locator('canvas').screenshot());
  let count = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (
      Math.abs((rgba[i] as number) - rgb[0]) <= 2 &&
      Math.abs((rgba[i + 1] as number) - rgb[1]) <= 2 &&
      Math.abs((rgba[i + 2] as number) - rgb[2]) <= 2
    ) {
      count++;
    }
  }
  return count;
}

/**
 * Walks right (hopping over the step) until the body is in the water, then waits there until
 * the explorer's HP is gone and a little more. Built against the Node simulation, so it follows
 * the pack's data rather than fixed tile positions.
 */
async function drownReplay() {
  const runtime = await loadSamplePack();
  const entry = runtime.entry as { roomId: string; spawnId: string };
  const start: StartState = { ...entry, seed: 1, feelProfile: 'retro' };
  const world = createWorld(runtime, start);
  const walk = (ticks: number) => {
    const s = script().hold('right', ticks);
    for (let at = 0; at < ticks; at += 32) s.press('jump', { at, ticks: 12 });
    return s.build(ticks);
  };
  // Hop along until a few tiles before the first water, then walk in without jumping so the body
  // stays in it (the pool is shallow and a jump would carry it across).
  const room = runtime.rooms[entry.roomId];
  if (room === undefined) throw new Error('no entry room');
  const water = room.tileClasses.find((c) => c.hazard !== undefined);
  const firstWaterCol = Math.min(
    ...[...room.collision.keys()]
      .filter((i) => room.collision[i] === water?.id)
      .map((i) => i % room.widthTiles),
  );
  const slot = world.entities.slotOf(world.party.entityId);
  const frames: InputFrame[] = [];
  const hops = walk(600);
  for (let i = 0; i < 600 && world.party.hazardId === ''; i++) {
    const near = (world.entities.x[slot] as number) >> 8 >= (firstWaterCol - 3) * runtime.tileSize;
    const grounded = ((world.entities.contact[slot] as number) & 1) !== 0;
    const frame =
      near && grounded
        ? (script().hold('right', 1).build(1)[0] as InputFrame)
        : (hops[i] as InputFrame);
    frames.push(frame);
    step(world, frame, runtime);
  }
  const hazard = runtime.rules.hazards?.[world.party.hazardId];
  const hp = runtime.characters.explorer?.hp?.max ?? 0;
  if (hazard === undefined || hp === 0) throw new Error('the explorer did not reach the water');
  const recorder = new Recorder();
  // Then the going-down effect, if the pack has one (ADR-0025), and the switch after it.
  const down = runtime.rules.hp?.down;
  const effect = down === undefined ? 0 : down.blinkTicks + down.fallTicks + 1;
  for (const frame of [...frames, ...script().build(hazard.intervalTicks * (hp + 1) + effect)]) {
    recorder.push(frame);
  }
  const file = recorder.toFile(runtime, start);
  const node = runReplayHeadless(file, runtime);
  return { file, node, runtime };
}

test('the explorer runs out of HP in the water and the diver takes over', async ({ page }) => {
  test.setTimeout(60_000);
  const errors = await open(page);
  const { file, node, runtime } = await drownReplay();
  const fullBefore = await countColor(page, FULL);
  expect(fullBefore).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.__engine?.getStats().party)).toEqual(
    runtime.rules.party.members.map((id) => ({
      id,
      hp: runtime.characters[id]?.hp?.max,
      hpMax: runtime.characters[id]?.hp?.max,
      alive: true,
    })),
  );

  const result = (await page.evaluate(
    (replay) => window.__engine?.runReplay(replay as never),
    file,
  )) as ReplayResult;
  // The same end as Node, through the damage and the switch.
  expect(result.final.tick).toBe(node.world.tick);
  expect([...result.final.hash]).toEqual([...node.hash]);

  const stats = await page.evaluate(() => window.__engine?.getStats());
  expect(stats?.activeCharacter).toBe('diver');
  expect(stats?.party[0]).toMatchObject({ id: 'explorer', hp: 0, alive: false });
  expect(stats?.party[1]?.alive).toBe(true);
  // The HUD gauges shrink with the HP left: the explorer's is empty, so the full part of both
  // together drops at least by the explorer's share (each gauge has the same length).
  const fullAfter = await countColor(page, FULL);
  const members = runtime.rules.party.members.length;
  expect(fullAfter).toBeLessThan(fullBefore);
  expect(fullAfter).toBeLessThanOrEqual(Math.ceil(fullBefore * ((members - 1) / members)) + 2);
  expect(errors).toEqual([]);
});
