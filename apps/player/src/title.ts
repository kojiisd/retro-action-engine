import type { UiDef, UiTitleDef } from '@retro-action-engine/core';
import { textWidth } from '@retro-action-engine/pack';
import type { OverlayRect, OverlayText, OverlayView } from '@retro-action-engine/renderer-phaser';
import type { MenuButton } from './menu';
import type { MenuStrings } from './menu-strings';

/**
 * The title screen (ADR-0023): which item is chosen, how the menu buttons move that, and what to
 * draw. Pure: the wiring (boot.ts) feeds the buttons and carries out the effect (start the game,
 * open the settings).
 */

export type TitleItem = 'continue' | 'start' | 'settings';

export interface TitleState {
  /** The items shown: `continue` first when there is a save to continue from (ADR-0027). */
  readonly items: readonly TitleItem[];
  /** Index in `items`. */
  readonly chosen: number;
}

/** The title as it opens: on `continue` when there is a save, else on `start`. */
export function openTitle(hasSaves: boolean): TitleState {
  return { items: hasSaves ? ['continue', 'start', 'settings'] : ['start', 'settings'], chosen: 0 };
}

export const OPEN_TITLE: TitleState = openTitle(false);

/** One menu button on the title: up and down move (wrapping round), confirm picks the item. */
export function titleStep(
  state: TitleState,
  button: MenuButton,
): { readonly state: TitleState; readonly effect?: TitleItem } {
  const n = state.items.length;
  switch (button) {
    case 'up':
      return { state: { ...state, chosen: (state.chosen + n - 1) % n } };
    case 'down':
      return { state: { ...state, chosen: (state.chosen + 1) % n } };
    case 'confirm':
      return { state, effect: state.items[state.chosen] as TitleItem };
    default:
      return { state };
  }
}

/** How dark the game behind the title is. */
const DIM = 0.45;

/**
 * The logo and the items for a display of `width` x `height` (the whole canvas): the logo
 * centered in the upper part, the items centered under it, a cursor left of the chosen one.
 */
export function titleView(
  state: TitleState,
  look: {
    readonly ui: UiDef;
    readonly title: UiTitleDef;
    readonly strings: MenuStrings;
    readonly width: number;
    readonly height: number;
  },
): OverlayView {
  const { ui, title, strings, width, height } = look;
  const { font, colors } = ui;
  const line = font.cellH + 4;
  const logoY = Math.max(4, Math.floor(height * 0.22));
  const labels = state.items.map((item) => strings.title[item]);
  const listW = Math.max(...labels.map((label) => textWidth(font, label)));
  const listX = (width - listW) >> 1;
  const listY = Math.max(logoY + title.logo.h + 16, Math.floor(height * 0.58));
  // A quiet window behind the items so they read on any background.
  const pad = 6;
  const cursorW = 8;
  const rects: OverlayRect[] = [
    {
      x: listX - pad - cursorW,
      y: listY - pad,
      w: listW + 2 * pad + cursorW,
      h: line * labels.length + 2 * pad - 4,
      color: colors.border,
    },
    {
      x: listX - pad - cursorW + 1,
      y: listY - pad + 1,
      w: listW + 2 * pad + cursorW - 2,
      h: line * labels.length + 2 * pad - 6,
      color: colors.fill,
    },
  ];
  const texts: OverlayText[] = labels.map((label, i) => ({
    x: (width - textWidth(font, label)) >> 1,
    y: listY + i * line,
    text: label,
    color: i === state.chosen ? colors.accent : colors.text,
  }));
  // A right-pointing triangle, 4 px wide, centered on the chosen line.
  const chosen = texts[state.chosen] as OverlayText;
  const mid = chosen.y + (font.ascent >> 1) + 1;
  for (let i = 0; i < 4; i++) {
    rects.push({
      x: chosen.x - cursorW + i,
      y: mid - 3 + i,
      w: 1,
      h: 7 - 2 * i,
      color: colors.cursor,
    });
  }
  return {
    dim: DIM,
    rects,
    texts,
    sprites: [
      {
        x: (width - title.logo.w) >> 1,
        y: logoY,
        atlas: title.logo.atlas,
        frame: title.logo.frame,
      },
    ],
  };
}
