import { expect, type Page, test } from '@playwright/test';
import {
  createWorld,
  fromPx,
  type InputFrame,
  type PackRuntime,
  Recorder,
  type ReplayFile,
  runReplayHeadless,
  type StartState,
  script,
  step,
} from '@retro-action-engine/core';
import type { ReplayResult } from '../src/engine-hooks';
import { loadSamplePack } from '../src/test-support';
import { startGame } from './menus';

// Enemies in the browser (M3-4a, ADR-0022): a fight with the first beetle of the sample pack
// (it hurts the body, two swings beat it) gives the same hash every tick as Node.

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

/**
 * Records a fight in Node: from the start, walk right (hopping over the steps) until the first
 * beetle is close, then stand and swing now and then until it is gone. Returns the replay and
 * what happened on the way.
 */
function fight(runtime: PackRuntime): { file: ReplayFile; hurt: boolean; beaten: boolean } {
  const start: StartState = {
    ...(runtime.entry as { roomId: string; spawnId: string }),
    seed: 1,
    feelProfile: runtime.feelDefault as string,
  };
  const world = createWorld(runtime, start);
  const recorder = new Recorder();
  const s = world.entities;
  const body = s.slotOf(world.party.entityId);
  const first = world.enemies[0]?.id as number;
  const total = world.enemies.length;
  const alive = () => world.enemies.some((e) => e.id === first);
  const gap = () => Math.abs((s.x[s.slotOf(first)] as number) - (s.x[body] as number));
  const full = world.party.hp[0] as number;
  const play = (frame: InputFrame) => {
    recorder.push(frame);
    step(world, frame, runtime);
  };
  const T = runtime.tileSize;
  for (let i = 0; i < 900 && alive() && gap() > fromPx(T * 3); i++) {
    play(
      script()
        .hold(i % 30 < 20 ? ['right', 'jump'] : 'right', 1)
        .build(1)[0] as InputFrame,
    );
  }
  for (let i = 0; i < 900 && alive(); i++) {
    const swing = gap() < fromPx(T * 2) && i % 6 === 0;
    play((swing ? script().tap('attack') : script()).build(1)[0] as InputFrame);
  }
  play(script().build(30)[0] as InputFrame);
  return {
    file: recorder.toFile(runtime, start),
    hurt: (world.party.hp[world.party.activeIndex] as number) < full,
    // Only that one is gone: nobody went down and brought the others back.
    beaten: !alive() && world.enemies.length === total - 1,
  };
}

test('Determinism (c): a fight with a beetle gives the same hash every tick as Node', async ({
  page,
}) => {
  const errors = await open(page);
  const runtime = await loadSamplePack();
  const { file, beaten, hurt } = fight(runtime);
  expect(hurt).toBe(true);
  expect(beaten).toBe(true);
  const expected = runReplayHeadless(file, runtime, { checkpointEvery: 1 }).checkpoints.map(
    ({ tick, hash }) => ({ tick, hash: [...hash] }),
  );
  const result = (await page.evaluate(
    (replay) => window.__engine?.runReplay(replay as never),
    file as unknown,
  )) as ReplayResult;
  expect(result.ticks.map(({ tick, hash }) => ({ tick, hash: [...hash] }))).toEqual(expected);
  expect(errors).toEqual([]);
});
