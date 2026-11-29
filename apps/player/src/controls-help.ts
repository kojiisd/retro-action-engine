import type { ActionId } from '@retro-action-engine/core';
import { keyLabel, type UiStrings } from './ui-strings';

/**
 * The controls line shown under the game screen on PC: the first key of each action, from the
 * bindings in use (the user's own included), e.g. "←→ 移動 / ↑↓ はしご・扉 / Z ジャンプ".
 */

/** What the line needs from the bindings (`ActionMap` fits). */
export interface KeyBindings {
  keyboardFor(action: ActionId): readonly string[];
}

type Part = readonly [readonly ActionId[], keyof UiStrings['help']];

const PARTS: readonly Part[] = [
  [['left', 'right'], 'move'],
  [['up', 'down'], 'climb'],
  [['jump'], 'jump'],
  [['attack'], 'attack'],
  [['switch'], 'switch'],
  [['menu'], 'menu'],
];

export function controlsHelp(
  bindings: KeyBindings,
  strings: UiStrings,
  options: { readonly canSwitch: boolean },
): string {
  return PARTS.filter(([, label]) => label !== 'switch' || options.canSwitch)
    .flatMap(([actions, label]) => {
      const keys = actions.map((a) => bindings.keyboardFor(a)[0]);
      // An action with no key is left out rather than shown with a gap.
      if (keys.some((k) => k === undefined)) return [];
      const shown = keys.map((k) => keyLabel(k as string, strings)).join('');
      return [`${shown} ${strings.help[label]}`];
    })
    .join(' / ');
}
