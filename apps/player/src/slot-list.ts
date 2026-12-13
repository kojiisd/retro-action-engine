import type { UiDef } from '@retro-action-engine/core';
import { textWidth } from '@retro-action-engine/pack';
import type { OverlayRect, OverlayText, OverlayView } from '@retro-action-engine/renderer-phaser';
import type { MenuButton } from './menu';
import type { MenuStrings } from './menu-strings';
import { playtimeText, type SlotContent, type SlotId } from './save-data';

/**
 * The save window at a save point and the load window from the title (ADR-0027): a heading,
 * one row per slot and a cancel row. Pure: the wiring (boot.ts) feeds the buttons and does the
 * saving or loading.
 */

export interface SlotRow {
  readonly id: SlotId | 'cancel';
  readonly label: string;
  /** Right-aligned: the play time, or empty, or why it cannot be loaded. */
  readonly detail: string;
  readonly enabled: boolean;
}

export interface SlotListState {
  /** Index in the rows. */
  readonly chosen: number;
}

/**
 * The rows: for saving, the manual slots (any can be saved over); for loading, every slot with
 * only those this pack can load enabled. Then cancel.
 */
export function slotRows(
  purpose: 'save' | 'load',
  slots: ReadonlyArray<{ readonly id: SlotId; readonly content: SlotContent }>,
  strings: MenuStrings,
): SlotRow[] {
  const rows = slots
    .filter((s) => purpose === 'load' || s.id !== 'auto')
    .map(({ id, content }) => ({
      id,
      label: id === 'auto' ? strings.save.auto : strings.save.slot(id),
      detail:
        content.kind === 'ok'
          ? playtimeText(content.save.playtimeTicks)
          : content.kind === 'empty'
            ? strings.save.empty
            : strings.save.unusable,
      enabled: purpose === 'save' || content.kind === 'ok',
    }));
  return [...rows, { id: 'cancel', label: strings.save.cancel, detail: '', enabled: true }];
}

/** Opens on the first row that can be chosen. */
export function openSlotList(rows: readonly SlotRow[]): SlotListState {
  const first = rows.findIndex((r) => r.enabled);
  return { chosen: first < 0 ? rows.length - 1 : first };
}

/**
 * One menu button: up and down move (wrapping round), confirm picks an enabled row, cancel
 * leaves. Returns the row picked, if any.
 */
export function slotListStep(
  state: SlotListState,
  button: MenuButton,
  rows: readonly SlotRow[],
): { readonly state: SlotListState; readonly effect?: SlotId | 'cancel' } {
  const n = rows.length;
  switch (button) {
    case 'up':
      return { state: { chosen: (state.chosen + n - 1) % n } };
    case 'down':
      return { state: { chosen: (state.chosen + 1) % n } };
    case 'confirm': {
      const row = rows[state.chosen];
      return row?.enabled === true ? { state, effect: row.id } : { state };
    }
    case 'cancel':
      return { state, effect: 'cancel' };
    default:
      return { state };
  }
}

/** How dark the game behind the window is. */
const DIM = 0.45;

/** The window, centered, for a display of `width` x `height` (the whole canvas). */
export function slotListView(
  state: SlotListState,
  look: {
    readonly ui: UiDef;
    readonly heading: string;
    readonly rows: readonly SlotRow[];
    readonly width: number;
    readonly height: number;
  },
): OverlayView {
  const { ui, heading, rows, width, height } = look;
  const { font, colors } = ui;
  const line = font.cellH + 2;
  const pad = 6;
  const cursorW = 8;
  const gap = 16;
  const labelW = Math.max(...rows.map((r) => textWidth(font, r.label)));
  const detailW = Math.max(0, ...rows.map((r) => textWidth(font, r.detail)));
  const innerW = Math.max(textWidth(font, heading), cursorW + labelW + gap + detailW);
  const w = Math.min(width - 8, innerW + pad * 2 + 2);
  const h = pad * 2 + line * (rows.length + 1) + 4;
  const x = (width - w) >> 1;
  const y = Math.max(4, (height - h) >> 1);
  const rects: OverlayRect[] = [
    { x, y, w, h, color: colors.border },
    { x: x + 1, y: y + 1, w: w - 2, h: h - 2, color: colors.fill },
  ];
  const texts: OverlayText[] = [{ x: x + pad, y: y + pad, text: heading, color: colors.accent }];
  rows.forEach((row, i) => {
    const ty = y + pad + line * (i + 1) + 4;
    const color = !row.enabled ? colors.dim : i === state.chosen ? colors.accent : colors.text;
    texts.push({ x: x + pad + cursorW, y: ty, text: row.label, color });
    if (row.detail !== '') {
      const dx = x + w - pad - textWidth(font, row.detail);
      texts.push({ x: dx, y: ty, text: row.detail, color: row.enabled ? colors.text : colors.dim });
    }
    if (i === state.chosen) {
      // A right-pointing triangle, 4 px wide, centered on the line.
      const mid = ty + (font.ascent >> 1) + 1;
      for (let k = 0; k < 4; k++) {
        rects.push({ x: x + pad + k, y: mid - 3 + k, w: 1, h: 7 - 2 * k, color: colors.cursor });
      }
    }
  });
  return { dim: DIM, rects, texts, sprites: [] };
}
