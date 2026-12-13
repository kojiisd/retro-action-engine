import type { UiTitleDef } from '@retro-action-engine/core';
import type { LoadedRuntime } from '@retro-action-engine/pack';
import { textWidth } from '@retro-action-engine/pack';
import { beforeAll, describe, expect, it } from 'vitest';
import type { MenuButton } from './menu';
import { MENU_STRINGS } from './menu-strings';
import { loadSamplePack } from './test-support';
import { OPEN_TITLE, openTitle, type TitleState, titleStep, titleView } from './title';

let runtime: LoadedRuntime;
let title: UiTitleDef;
beforeAll(async () => {
  runtime = await loadSamplePack();
  title = runtime.ui?.title as UiTitleDef;
});

const press = (buttons: readonly MenuButton[], from: TitleState = OPEN_TITLE) => {
  let state = from;
  const effects: string[] = [];
  for (const button of buttons) {
    const result = titleStep(state, button);
    state = result.state;
    if (result.effect !== undefined) effects.push(result.effect);
  }
  return { state, effects };
};

describe('title screen (ADR-0023)', () => {
  it('opens on "start", and confirm starts the game', () => {
    expect(press(['confirm']).effects).toEqual(['start']);
  });

  it('moves with up and down, wrapping round, and confirm picks the chosen item', () => {
    expect(press(['down', 'confirm']).effects).toEqual(['settings']);
    expect(press(['up', 'confirm']).effects).toEqual(['settings']);
    expect(press(['down', 'down', 'confirm']).effects).toEqual(['start']);
    // Cancel does nothing on the title: there is nothing to go back to.
    expect(press(['down', 'cancel'])).toEqual({
      state: { ...OPEN_TITLE, chosen: 1 },
      effects: [],
    });
  });

  it('puts "continue" first, and opens on it, when there is a save (ADR-0027)', () => {
    const withSave = openTitle(true);
    expect(withSave.items).toEqual(['continue', 'start', 'settings']);
    expect(press(['confirm'], withSave).effects).toEqual(['continue']);
    expect(press(['down', 'confirm'], withSave).effects).toEqual(['start']);
    expect(openTitle(false)).toEqual(OPEN_TITLE);
  });

  for (const lang of ['ja', 'en'] as const) {
    it(`draws the logo over the items, centered, the chosen one marked (${lang})`, () => {
      const ui = runtime.ui;
      if (ui === undefined) throw new Error('no ui');
      const { width, height } = runtime.display as { width: number; height: number };
      const strings = MENU_STRINGS[lang];
      const look = { ui, title, strings, width, height };
      const view = titleView(OPEN_TITLE, look);
      expect(view.dim).toBeGreaterThan(0);
      const [logo] = view.sprites;
      expect(view.sprites).toHaveLength(1);
      expect(logo).toMatchObject({ atlas: title.logo.atlas, frame: title.logo.frame });
      expect(logo?.x).toBe((width - title.logo.w) >> 1);
      expect(view.texts.map((t) => t.text)).toEqual([strings.title.start, strings.title.settings]);
      for (const text of view.texts) {
        // Centered, under the logo, inside the screen.
        expect(text.x).toBe((width - textWidth(ui.font, text.text)) >> 1);
        expect(text.y).toBeGreaterThanOrEqual((logo?.y ?? 0) + title.logo.h);
        expect(text.y + ui.font.cellH).toBeLessThanOrEqual(height);
      }
      expect(view.texts.map((t) => t.color)).toEqual([ui.colors.accent, ui.colors.text]);
      // The chosen line moves the highlight and the cursor with it.
      const down = titleView({ ...OPEN_TITLE, chosen: 1 }, look);
      expect(down.texts.map((t) => t.color)).toEqual([ui.colors.text, ui.colors.accent]);
      const cursorY = (v: typeof view) =>
        Math.min(
          ...v.rects.filter((r) => r.color === ui.colors.cursor && r.w === 1).map((r) => r.y),
        );
      expect(cursorY(down) - cursorY(view)).toBe((down.texts[1]?.y ?? 0) - (view.texts[0]?.y ?? 0));
    });
  }
});
