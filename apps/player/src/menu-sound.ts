import type { UiSoundEvent } from '@retro-action-engine/core';
import type { MenuButton } from './menu';

/**
 * The sound of one button in a menu window (ADR-0033): moving the cursor (only when it moved),
 * choosing, and going back. `before` and `after` are the window's state around the press.
 */
export function menuSound(
  button: MenuButton,
  before: unknown,
  after: unknown,
): UiSoundEvent | undefined {
  if (button === 'confirm') return 'menuConfirm';
  if (button === 'cancel') return 'menuCancel';
  if (button === 'menu') return undefined;
  return JSON.stringify(before) === JSON.stringify(after) ? undefined : 'menuMove';
}
