import type { LoadedRuntime } from '@retro-action-engine/pack';
import { beforeAll, describe, expect, it } from 'vitest';
import type { MenuButton } from './menu';
import { MENU_STRINGS } from './menu-strings';
import type { SaveData, SlotContent, SlotId } from './save-data';
import { openSlotList, type SlotRow, slotListStep, slotListView, slotRows } from './slot-list';
import { loadSamplePack } from './test-support';

let runtime: LoadedRuntime;
beforeAll(async () => {
  runtime = await loadSamplePack();
});

const ja = MENU_STRINGS.ja;
const ok = (ticks: number): SlotContent => ({
  kind: 'ok',
  save: { playtimeTicks: ticks } as SaveData,
});
const SLOTS: ReadonlyArray<{ id: SlotId; content: SlotContent }> = [
  { id: 1, content: ok(3600 * 5) },
  { id: 2, content: { kind: 'empty' } },
  { id: 3, content: { kind: 'unusable', reason: 'version' } },
  { id: 'auto', content: ok(3600 * 61) },
];

const press = (rows: readonly SlotRow[], buttons: MenuButton[]) => {
  let state = openSlotList(rows);
  const effects: unknown[] = [];
  for (const b of buttons) {
    const r = slotListStep(state, b, rows);
    state = r.state;
    if (r.effect !== undefined) effects.push(r.effect);
  }
  return { state, effects };
};

describe('save and load windows (ADR-0027)', () => {
  it('saving offers the manual slots, any of them, then cancel', () => {
    const rows = slotRows('save', SLOTS, ja);
    expect(rows.map((r) => [r.id, r.label, r.detail, r.enabled])).toEqual([
      [1, ja.save.slot(1), '0:05', true],
      [2, ja.save.slot(2), ja.save.empty, true],
      [3, ja.save.slot(3), ja.save.unusable, true],
      ['cancel', ja.save.cancel, '', true],
    ]);
    expect(press(rows, ['down', 'confirm']).effects).toEqual([2]);
    expect(press(rows, ['cancel']).effects).toEqual(['cancel']);
  });

  it('loading offers every slot but only those it can load, and opens on the first of them', () => {
    const rows = slotRows('load', SLOTS, ja);
    expect(rows.map((r) => [r.id, r.enabled])).toEqual([
      [1, true],
      [2, false],
      [3, false],
      ['auto', true],
      ['cancel', true],
    ]);
    expect(press(rows, ['confirm']).effects).toEqual([1]);
    // An empty slot cannot be chosen; wrapping up from the top reaches cancel.
    expect(press(rows, ['down', 'confirm']).effects).toEqual([]);
    expect(press(rows, ['up', 'up', 'confirm']).effects).toEqual(['auto']);
    expect(press(rows, ['up', 'confirm']).effects).toEqual(['cancel']);
  });

  it('draws the heading and the rows in the screen, dimming what cannot be chosen', () => {
    const ui = runtime.ui;
    if (ui === undefined) throw new Error('no ui');
    const { width, height } = runtime.display as { width: number; height: number };
    const rows = slotRows('load', SLOTS, ja);
    const view = slotListView(openSlotList(rows), {
      ui,
      heading: ja.save.load,
      rows,
      width,
      height,
    });
    expect(view.texts[0]?.text).toBe(ja.save.load);
    const label = (text: string) => view.texts.find((t) => t.text === text);
    expect(label(ja.save.slot(1))?.color).toBe(ui.colors.accent);
    expect(label(ja.save.slot(2))?.color).toBe(ui.colors.dim);
    for (const t of view.texts) {
      expect(t.x).toBeGreaterThanOrEqual(0);
      expect(t.y + ui.font.cellH).toBeLessThanOrEqual(height);
    }
  });
});
