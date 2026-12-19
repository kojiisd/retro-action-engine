import { describe, expect, it } from 'vitest';
import { fontCssUrl, parseFontUrl } from './fonts';

describe('fontCssUrl', () => {
  it('asks for one weight of Noto Sans JP and only the given characters', () => {
    const url = new URL(fontCssUrl(700, 'Aあ。'));
    expect(url.origin).toBe('https://fonts.googleapis.com');
    expect(url.searchParams.get('family')).toBe('Noto Sans JP:wght@700');
    expect(url.searchParams.get('text')).toBe('Aあ。');
  });
});

describe('parseFontUrl', () => {
  const css = (src: string) => `@font-face {\n  font-family: 'Noto Sans JP';\n  src: ${src};\n}`;

  it('returns the TrueType URL', () => {
    const url = 'https://fonts.gstatic.com/l/font?kit=abc&v=v57';
    expect(parseFontUrl(css(`url(${url}) format('truetype')`))).toBe(url);
  });

  it('rejects other formats and hosts', () => {
    expect(() =>
      parseFontUrl(css("url(https://fonts.gstatic.com/x.woff2) format('woff2')")),
    ).toThrowError(/TrueType/);
    expect(() =>
      parseFontUrl(css("url(https://example.com/x.ttf) format('truetype')")),
    ).toThrowError(/host/);
    expect(() => parseFontUrl('')).toThrowError(/no font URL/);
  });
});
