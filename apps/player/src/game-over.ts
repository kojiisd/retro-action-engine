import type { UiDef } from '@retro-action-engine/core';
import { textWidth } from '@retro-action-engine/pack';
import type { OverlayRect, OverlayText, OverlayView } from '@retro-action-engine/renderer-phaser';
import type { MenuButton } from './menu';
import type { MenuStrings } from './menu-strings';

/**
 * The game over window (ADR-0028): which item is chosen, how the menu buttons move that, and
 * what to draw. Pure: the wiring (boot.ts) feeds the buttons and carries out the effect (the
 * load window, the title, or a new game).
 */

/** `title` in a pack with a title screen (ADR-0023), `restart` in one without. */
export type GameOverItem = 'continue' | 'title' | 'restart';

export interface GameOverState {
  /** The items shown: `continue` first when there is a save to continue from. */
  readonly items: readonly GameOverItem[];
  /** Index in `items`. */
  readonly chosen: number;
}

/** The window as it opens, on its first item. */
export function openGameOver(hasSaves: boolean, hasTitle: boolean): GameOverState {
  const back: GameOverItem = hasTitle ? 'title' : 'restart';
  return { items: hasSaves ? ['continue', back] : [back], chosen: 0 };
}

/**
 * One menu button: up and down move (wrapping round), confirm picks the item. Cancel does
 * nothing: the game cannot go on from here.
 */
export function gameOverStep(
  state: GameOverState,
  button: MenuButton,
): { readonly state: GameOverState; readonly effect?: GameOverItem } {
  const n = state.items.length;
  switch (button) {
    case 'up':
      return { state: { ...state, chosen: (state.chosen + n - 1) % n } };
    case 'down':
      return { state: { ...state, chosen: (state.chosen + 1) % n } };
    case 'confirm':
      return { state, effect: state.items[state.chosen] as GameOverItem };
    default:
      return { state };
  }
}

/** How dark the game behind the window is: darker than the menus, the game is over. */
const DIM = 0.6;

/**
 * The window, centered, for a display of `width` x `height` (the whole canvas): the heading,
 * then the items, each centered, a cursor left of the chosen one.
 */
export function gameOverView(
  state: GameOverState,
  look: {
    readonly ui: UiDef;
    readonly strings: MenuStrings;
    readonly width: number;
    readonly height: number;
  },
): OverlayView {
  const { ui, strings, width, height } = look;
  const { font, colors } = ui;
  const line = font.cellH + 4;
  const pad = 8;
  const cursorW = 8;
  const heading = strings.gameOver.heading;
  const labels = state.items.map((item) => strings.gameOver[item]);
  const innerW = Math.max(
    textWidth(font, heading),
    cursorW * 2 + Math.max(...labels.map((label) => textWidth(font, label))),
  );
  const w = Math.min(width - 8, innerW + pad * 2 + 2);
  // The heading, a gap of half a line, then the items.
  const h = pad * 2 + line * (labels.length + 1) + (line >> 1) - 4;
  const x = (width - w) >> 1;
  const y = Math.max(4, (height - h) >> 1);
  const rects: OverlayRect[] = [
    { x, y, w, h, color: colors.border },
    { x: x + 1, y: y + 1, w: w - 2, h: h - 2, color: colors.fill },
  ];
  const centered = (text: string) => x + ((w - textWidth(font, text)) >> 1);
  const texts: OverlayText[] = [
    { x: centered(heading), y: y + pad, text: heading, color: colors.accent },
  ];
  labels.forEach((label, i) => {
    const ty = y + pad + line * (i + 1) + (line >> 1);
    const tx = centered(label);
    texts.push({
      x: tx,
      y: ty,
      text: label,
      color: i === state.chosen ? colors.accent : colors.text,
    });
    if (i === state.chosen) {
      // A right-pointing triangle, 4 px wide, centered on the line.
      const mid = ty + (font.ascent >> 1) + 1;
      for (let k = 0; k < 4; k++) {
        rects.push({
          x: tx - cursorW + k,
          y: mid - 3 + k,
          w: 1,
          h: 7 - 2 * k,
          color: colors.cursor,
        });
      }
    }
  });
  return { dim: DIM, rects, texts, sprites: [] };
}
