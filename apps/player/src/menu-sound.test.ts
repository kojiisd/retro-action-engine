import { describe, expect, it } from 'vitest';
import { menuSound } from './menu-sound';

describe('menuSound (ADR-0033)', () => {
  it('moves only when the cursor moved, and always confirms and cancels', () => {
    expect(menuSound('down', { cursor: 0 }, { cursor: 1 })).toBe('menuMove');
    expect(menuSound('up', { cursor: 0 }, { cursor: 0 })).toBeUndefined();
    expect(menuSound('confirm', { cursor: 0 }, { cursor: 0 })).toBe('menuConfirm');
    expect(menuSound('cancel', { cursor: 1 }, { cursor: 0 })).toBe('menuCancel');
  });
});
