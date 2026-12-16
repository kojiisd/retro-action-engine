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
import type { MenuState } from '../src/menu';
import { loadSamplePack } from '../src/test-support';
import { startGame } from './menus';

// Items (M3-3, ADR-0021): picking up the pickaxe in the browser gives the same hash every tick as
// Node, the message shows at the bottom for a while, and the menu's items page lists it.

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

const stats = (page: Page) => page.evaluate(() => window.__engine?.getStats());
const menu = (page: Page): Promise<MenuState | null> =>
  page.evaluate(() => window.__engine?.getStats().menu ?? null);

/** Screenshots for the owner's check (only when MENU_SHOT_DIR is set). */
async function shot(page: Page, name: string) {
  const dir = process.env.MENU_SHOT_DIR;
  if (dir === undefined) return;
  await page.locator('canvas').screenshot({ path: `${dir}/${name}.png` });
}

test.describe('items', () => {
  test.use({ locale: 'ja-JP' });

  test('picks up the pickaxe: the same hashes as Node, the message, and the items page', async ({
    page,
  }) => {
    const errors = await open(page);
    const runtime = await loadSamplePack();
    // From the spawn on the top shelf, walk right until the pickaxe is picked up.
    const start: StartState = {
      roomId: 'hub',
      spawnId: 'top-shelf',
      seed: 1,
      feelProfile: runtime.feelDefault as string,
    };
    const world = createWorld(runtime, start);
    const recorder = new Recorder();
    const play = (frames: readonly InputFrame[]) => {
      for (const frame of frames) {
        recorder.push(frame);
        step(world, frame, runtime);
      }
    };
    for (let i = 0; i < 300 && world.inventory.pickaxe === undefined; i++) {
      play(script().hold('right', 1).build(1));
    }
    play(script().build(10));
    expect(world.inventory).toEqual({ pickaxe: 1 });
    const file = recorder.toFile(runtime, start);
    const expected = runReplayHeadless(file, runtime, { checkpointEvery: 1 }).checkpoints.map(
      ({ tick, hash }) => ({ tick, hash: [...hash] }),
    );
    const result = (await page.evaluate(
      (replay) => window.__engine?.runReplay(replay as never),
      file as unknown,
    )) as ReplayResult;
    expect(result.ticks.map(({ tick, hash }) => ({ tick, hash: [...hash] }))).toEqual(expected);

    // The message, at the bottom of the screen.
    await expect.poll(async () => (await stats(page))?.toast).toBe('つるはし を てにいれた');
    expect((await stats(page))?.inventory).toEqual([{ id: 'pickaxe', count: 1 }]);
    await shot(page, 'item-toast');

    // The items page: the second line of the menu. The message waits while the menu is open.
    await page.keyboard.press('Enter');
    await expect.poll(() => menu(page)).toEqual({ level: 'top', top: 0, member: 0, item: 0 });
    await page.keyboard.press('ArrowDown');
    await expect.poll(async () => (await menu(page))?.top).toBe(1);
    await shot(page, 'menu-items');
    // Confirm goes into the list (ADR-0030); the pickaxe is only to look at, so nothing happens.
    await page.keyboard.press('KeyZ');
    await expect.poll(() => menu(page)).toEqual({ level: 'items', top: 1, member: 0, item: 0 });
    await page.keyboard.press('KeyZ');
    await page.waitForTimeout(200);
    expect(await menu(page)).toEqual({ level: 'items', top: 1, member: 0, item: 0 });
    await page.keyboard.press('KeyX');
    await expect.poll(() => menu(page)).toEqual({ level: 'top', top: 1, member: 0, item: 0 });
    // The map page, the next line (M3-6b): the room the party is in.
    await page.keyboard.press('ArrowDown');
    await expect.poll(async () => (await menu(page))?.top).toBe(2);
    await shot(page, 'menu-map');
    await page.keyboard.press('ArrowUp');
    await expect.poll(async () => (await menu(page))?.top).toBe(1);
    await page.waitForTimeout(2500);
    expect((await stats(page))?.toast).toBe('つるはし を てにいれた');
    await page.keyboard.press('Enter');
    await expect.poll(() => menu(page)).toBeNull();
    // Back in the game, the message goes after about two seconds.
    await expect.poll(async () => (await stats(page))?.toast, { timeout: 5000 }).toBeNull();
    expect(errors).toEqual([]);
  });

  test('uses the return ring from the menu: back at the save point, the same hashes as Node (ADR-0030)', async ({
    page,
  }) => {
    const errors = await open(page);
    const runtime = await loadSamplePack();
    await shot(page, 'return-ring-floor');
    // Walk right from the start, past the save point and over the step after it, until the ring
    // is picked up.
    await page.keyboard.down('ArrowRight');
    for (let i = 0; i < 40; i++) {
      if (((await stats(page))?.inventory.length ?? 0) > 0) break;
      await page.keyboard.press('Space');
      await page.waitForTimeout(250);
    }
    await page.keyboard.up('ArrowRight');
    expect((await stats(page))?.inventory).toEqual([{ id: 'return-ring', count: 1 }]);
    expect((await stats(page))?.spawn).toBe('start');
    // The menu: items, into the list, the ring, use.
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await menu(page))?.level).toBe('top');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('KeyZ');
    await expect.poll(() => menu(page)).toEqual({ level: 'items', top: 1, member: 0, item: 0 });
    await shot(page, 'menu-return-ring');
    await page.keyboard.press('KeyZ');
    await expect.poll(() => menu(page)).toBeNull();
    // Back at the save point of the hub, with the ring kept.
    const save = runtime.rooms.hub?.gimmicks?.find((g) => g.type === 'savePoint');
    await expect
      .poll(async () => (await stats(page))?.spawn, { timeout: 5000 })
      .toBe(`save:${save?.objectId}`);
    await expect.poll(async () => (await stats(page))?.transition).toBe('none');
    expect((await stats(page))?.room).toBe('hub');
    expect((await stats(page))?.inventory).toEqual([{ id: 'return-ring', count: 1 }]);

    // The recording carries the command, and replays the same in the browser and in Node.
    const file = await page.evaluate(() => window.__engine?.recording());
    if (file === undefined) throw new Error('no recording');
    expect(file.frames.filter((f) => f.length === 5)).toHaveLength(1);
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
});
