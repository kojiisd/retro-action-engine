import { describe, expect, it } from 'vitest';
import { parseOgpConfig } from './config';
import {
  buildLayout,
  CARD_HEIGHT,
  CARD_SLOTS,
  CARD_WIDTH,
  HEIGHT,
  type OgpElement,
  textTop,
  WIDTH,
} from './layout';

const config = (cards: number) =>
  parseOgpConfig({
    title: 'Arcade',
    lines: [
      { text: '一行目', size: 27 },
      { text: 'Second line', size: 24 },
    ],
    domain: 'example.jp',
    cards: Array.from({ length: cards }, (_, i) => ({
      image: `images/${i}.png`,
      pixelated: i === 1,
    })),
  });

const walk = (element: OgpElement): OgpElement[] => {
  const children = element.props.children;
  return [element, ...(Array.isArray(children) ? children.flatMap(walk) : [])];
};
const texts = (element: OgpElement) =>
  walk(element).flatMap((e) => (typeof e.props.children === 'string' ? [e.props.children] : []));
const images = (element: OgpElement) => walk(element).filter((e) => e.type === 'img');

describe('buildLayout', () => {
  it('draws the title, every line and the domain', () => {
    const tree = buildLayout(config(2), ['data:a', 'data:b']);
    expect(texts(tree)).toEqual(['Arcade', '一行目', 'Second line', 'example.jp']);
    expect(tree.props.style).toMatchObject({ width: WIDTH, height: HEIGHT });
  });

  it('puts the cards in order and scales only pixel art with pixelated rendering', () => {
    const imgs = images(buildLayout(config(2), ['data:a', 'data:b']));
    expect(imgs.map((e) => e.props.src)).toEqual(['data:a', 'data:b']);
    expect(imgs.map((e) => e.props.style?.imageRendering)).toEqual([undefined, 'pixelated']);
  });

  it('keeps every card slot inside the image', () => {
    for (const slots of Object.values(CARD_SLOTS)) {
      for (const [left, top] of slots) {
        expect(left).toBeGreaterThanOrEqual(0);
        expect(top).toBeGreaterThanOrEqual(0);
        expect(left + CARD_WIDTH).toBeLessThanOrEqual(WIDTH);
        expect(top + CARD_HEIGHT).toBeLessThanOrEqual(HEIGHT);
      }
    }
  });

  it('has a layout for each card count the config accepts', () => {
    expect(() => buildLayout(config(1), ['data:a'])).not.toThrow();
    expect(() => buildLayout(config(2), ['data:a', 'data:b'])).not.toThrow();
  });

  it('rejects a card image count that does not match the config', () => {
    expect(() => buildLayout(config(2), ['data:a'])).toThrowError(/expected 2/);
  });

  it('moves the text block up for each extra line', () => {
    expect(textTop(1)).toBe(200);
    expect(textTop(2)).toBe(184);
  });
});
