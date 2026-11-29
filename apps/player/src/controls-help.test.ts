import type { ActionId } from '@retro-action-engine/core';
import { describe, expect, it } from 'vitest';
import { controlsHelp, type KeyBindings } from './controls-help';
import { uiStrings } from './ui-strings';

// Fictional bindings: the line follows whatever is bound, the user's own keys included.
const bindings = (keys: Partial<Record<ActionId, string[]>>): KeyBindings => ({
  keyboardFor: (action) => keys[action] ?? [],
});
const DEFAULTS = {
  left: ['ArrowLeft', 'KeyA'],
  right: ['ArrowRight'],
  up: ['ArrowUp'],
  down: ['ArrowDown'],
  jump: ['KeyZ', 'Space'],
  attack: ['KeyX'],
  switch: ['KeyC'],
  menu: ['Enter'],
};

describe('controls line (PC)', () => {
  it('shows the first key of each action, in Japanese and English', () => {
    expect(controlsHelp(bindings(DEFAULTS), uiStrings(['ja-JP']), { canSwitch: true })).toBe(
      '←→ 移動 / ↑↓ はしご・扉 / Z ジャンプ / X 剣 / C 交代 / Enter メニュー',
    );
    expect(controlsHelp(bindings(DEFAULTS), uiStrings(['en-US']), { canSwitch: true })).toBe(
      '←→ Move / ↑↓ Ladders, doors / Z Jump / X Sword / C Switch / Enter Menu',
    );
  });

  it('follows rebound keys, leaves out switching when the party cannot, and unbound actions', () => {
    const line = controlsHelp(
      bindings({ ...DEFAULTS, jump: ['Space'], attack: [] }),
      uiStrings(['ja']),
      { canSwitch: false },
    );
    expect(line).toBe('←→ 移動 / ↑↓ はしご・扉 / スペース ジャンプ / Enter メニュー');
  });
});
