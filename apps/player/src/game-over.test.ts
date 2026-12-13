import type { UiDef } from '@retro-action-engine/core';
import type { LoadedRuntime } from '@retro-action-engine/pack';
import { textWidth } from '@retro-action-engine/pack';
import { beforeAll, describe, expect, it } from 'vitest';
import { type GameOverState, gameOverStep, gameOverView, openGameOver } from './game-over';
import type { MenuButton } from './menu';
import { MENU_STRINGS } from './menu-strings';
import { loadSamplePack } from './test-support';

let runtime: LoadedRuntime;
let ui: UiDef;
beforeAll(async () => {
  runtime = await loadSamplePack();
  ui = runtime.ui as UiDef;
});

const press = (buttons: readonly MenuButton[], from: GameOverState) => {
  let state = from;
  const effects: string[] = [];
  for (const button of buttons) {
    const result = gameOverStep(state, button);
    state = result.state;
    if (result.effect !== undefined) effects.push(result.effect);
  }
  return { state, effects };
};

describe('game over window (ADR-0028)', () => {
  it('offers "continue" first when there is a save, then the title or a new game', () => {
    expect(openGameOver(true, true)).toEqual({ items: ['continue', 'title'], chosen: 0 });
    expect(openGameOver(false, true)).toEqual({ items: ['title'], chosen: 0 });
    expect(openGameOver(true, false)).toEqual({ items: ['continue', 'restart'], chosen: 0 });
    expect(openGameOver(false, false)).toEqual({ items: ['restart'], chosen: 0 });
  });

  it('moves with up and down, wrapping round; confirm picks; cancel does nothing', () => {
    const open = openGameOver(true, true);
    expect(press(['confirm'], open).effects).toEqual(['continue']);
    expect(press(['down', 'confirm'], open).effects).toEqual(['title']);
    expect(press(['up', 'confirm'], open).effects).toEqual(['title']);
    expect(press(['down', 'down', 'confirm'], open).effects).toEqual(['continue']);
    // The game cannot go on from here: cancel does not close the window.
    expect(press(['cancel', 'cancel'], open)).toEqual({ state: open, effects: [] });
    expect(press(['down', 'down', 'confirm'], openGameOver(false, false)).effects).toEqual([
      'restart',
    ]);
  });

  for (const lang of ['ja', 'en'] as const) {
    it(`draws the heading over the items, centered in the screen, the chosen one marked (${lang})`, () => {
      const { width, height } = runtime.display as { width: number; height: number };
      const strings = MENU_STRINGS[lang];
      const look = { ui, strings, width, height };
      for (const hasTitle of [true, false]) {
        const open = openGameOver(true, hasTitle);
        const view = gameOverView(open, look);
        expect(view.dim).toBeGreaterThan(0);
        expect(view.texts.map((t) => t.text)).toEqual([
          strings.gameOver.heading,
          strings.gameOver.continue,
          hasTitle ? strings.gameOver.title : strings.gameOver.restart,
        ]);
        const [frame] = view.rects;
        if (frame === undefined) throw new Error('no window');
        // The window is inside the screen and centered; every line is centered in it.
        expect(frame.x).toBeGreaterThanOrEqual(0);
        expect(frame.x + frame.w).toBeLessThanOrEqual(width);
        expect(frame.y + frame.h).toBeLessThanOrEqual(height);
        expect(frame.x).toBe((width - frame.w) >> 1);
        for (const text of view.texts) {
          expect(text.x).toBe(frame.x + ((frame.w - textWidth(ui.font, text.text)) >> 1));
          expect(text.y + ui.font.cellH).toBeLessThanOrEqual(frame.y + frame.h);
        }
        expect(view.texts.map((t) => t.color)).toEqual([
          ui.colors.accent,
          ui.colors.accent,
          ui.colors.text,
        ]);
        // The cursor follows the chosen line.
        const down = gameOverView({ ...open, chosen: 1 }, look);
        expect(down.texts.map((t) => t.color)).toEqual([
          ui.colors.accent,
          ui.colors.text,
          ui.colors.accent,
        ]);
        const cursorY = (v: typeof view) =>
          Math.min(
            ...v.rects.filter((r) => r.color === ui.colors.cursor && r.w === 1).map((r) => r.y),
          );
        expect(cursorY(down) - cursorY(view)).toBe(
          (down.texts[2]?.y ?? 0) - (view.texts[1]?.y ?? 0),
        );
      }
    });
  }
});
