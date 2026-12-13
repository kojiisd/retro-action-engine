import { describe, expect, it } from 'vitest';
import { parseRange, satisfiesRange } from './semver';

describe('saveCompat ranges (ADR-0027)', () => {
  it('holds when every comparator holds', () => {
    expect(satisfiesRange('0.1.0', '>=0.1.0 <0.2.0')).toBe(true);
    expect(satisfiesRange('0.1.9', '>=0.1.0 <0.2.0')).toBe(true);
    expect(satisfiesRange('0.2.0', '>=0.1.0 <0.2.0')).toBe(false);
    expect(satisfiesRange('0.0.9', '>=0.1.0 <0.2.0')).toBe(false);
    expect(satisfiesRange('1.2.3', '1.2.3')).toBe(true);
    expect(satisfiesRange('1.2.4', '=1.2.3')).toBe(false);
    expect(satisfiesRange('1.10.0', '>1.9.0')).toBe(true);
    expect(satisfiesRange('2.0.0', '<=1.9.9')).toBe(false);
  });

  it('refuses what it does not read', () => {
    for (const range of ['', '^1.0.0', '~1.0.0', '>=1.0.0 || <0.5.0', '>=1.0', '1.0.0-beta']) {
      expect(parseRange(range)).toBeUndefined();
    }
    expect(satisfiesRange('one', '>=0.1.0')).toBe(false);
  });
});
