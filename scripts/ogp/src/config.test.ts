import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { charsOf, parseOgpConfig } from './config';

const valid = {
  title: 'Arcade',
  lines: [{ text: 'あいう', size: 27 }],
  domain: 'example.jp',
  cards: [{ image: 'apps/gallery/public/images/a.png', pixelated: true }],
};

describe('parseOgpConfig', () => {
  it('accepts the repository ogp.json', () => {
    const json = JSON.parse(readFileSync(new URL('../ogp.json', import.meta.url), 'utf8'));
    const config = parseOgpConfig(json);
    expect(config.title).toBe('Arcade');
    expect(config.cards.length).toBeGreaterThan(0);
  });

  it('accepts a minimal config', () => {
    expect(parseOgpConfig(valid)).toEqual(valid);
  });

  it('lists every problem in one error', () => {
    const bad = {
      title: '',
      lines: [{ text: 'x', size: 0 }],
      domain: 'example.jp',
      cards: [{ image: '../outside.png', pixelated: 'yes' }],
    };
    expect(() => parseOgpConfig(bad)).toThrowError(
      /title[\s\S]*lines\[0\]\.size[\s\S]*cards\[0\]\.image[\s\S]*cards\[0\]\.pixelated/,
    );
  });

  it('rejects absolute image paths', () => {
    const config = { ...valid, cards: [{ image: '/etc/passwd', pixelated: false }] };
    expect(() => parseOgpConfig(config)).toThrowError(/inside the repository/);
  });

  it('rejects card and line counts without a layout', () => {
    const card = valid.cards[0];
    expect(() => parseOgpConfig({ ...valid, cards: [] })).toThrowError(/cards/);
    expect(() => parseOgpConfig({ ...valid, cards: [card, card, card] })).toThrowError(/cards/);
    const line = valid.lines[0];
    expect(() => parseOgpConfig({ ...valid, lines: [line, line, line, line] })).toThrowError(
      /lines/,
    );
  });
});

describe('charsOf', () => {
  it('returns each drawn character once', () => {
    const chars = charsOf(parseOgpConfig({ ...valid, title: 'aab', domain: 'b.c' }));
    expect([...chars].sort()).toEqual([...new Set('aabb.cあいう')].sort());
  });
});
