import { describe, expect, it } from 'vitest';
import { isRelativePath, isRootGamePath } from './gallery-data';

describe('isRelativePath', () => {
  it('accepts paths relative to the gallery page', () => {
    expect(isRelativePath('play/2dsample/')).toBe(true);
    expect(isRelativePath('images/2dsample.png')).toBe(true);
  });

  it('rejects absolute paths, URLs, parent references and empty strings', () => {
    for (const path of [
      '/play/x/',
      'https://example.com/',
      'javascript:alert(1)',
      '../x',
      'a/../b',
      '',
    ]) {
      expect(isRelativePath(path)).toBe(false);
    }
  });
});

describe('isRootGamePath', () => {
  it('accepts a game path from the site root (external games)', () => {
    expect(isRootGamePath('/play/pocket-crown/')).toBe(true);
  });

  it('rejects anything else', () => {
    for (const path of [
      'play/x/',
      '/play/x',
      '/play/../x/',
      '/play/x/y/',
      '//evil.example/play/x/',
      '/pr-1/play/x/',
      'https://example.com/play/x/',
    ]) {
      expect(isRootGamePath(path)).toBe(false);
    }
  });
});
