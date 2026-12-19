/**
 * The design of the OGP image: an element tree in the shape satori takes (type and props, like a
 * React element without React). Pure: the card images come in as data URLs.
 *
 * Positions are absolute. satori computes "height: 100%" plus padding as taller than the parent,
 * which pushed the lower part out of the image in an earlier attempt.
 */
import type { OgpConfig } from './config.ts';

export const WIDTH = 1200;
export const HEIGHT = 630;
export const CARD_WIDTH = 520;
export const CARD_HEIGHT = 293;
export const FONT_FAMILY = 'Noto Sans JP';

const COLORS = {
  background: ['#12152b', '#1b1f3a', '#26205a'],
  title: '#ffffff',
  line: '#c7cbe6',
  domain: '#7dd3fc',
  cardBorder: '#3b4370',
  cardBackground: '#1b1f3a',
} as const;

/** Top-left corner of each card, by the number of cards (back to front). */
export const CARD_SLOTS: Readonly<Record<number, readonly (readonly [number, number])[]>> = {
  1: [[616, 168]],
  2: [
    [636, 44],
    [592, 290],
  ],
};

export type Style = Readonly<Record<string, string | number>>;

export interface OgpElement {
  readonly type: string;
  readonly props: {
    readonly style?: Style;
    readonly children?: string | readonly OgpElement[];
    readonly src?: string;
    readonly width?: number;
    readonly height?: number;
  };
}

const div = (style: Style, children: string | readonly OgpElement[]): OgpElement => ({
  type: 'div',
  props: { style, children },
});

/** The text block moves up by 16 px for each line after the first, to stay balanced. */
export function textTop(lineCount: number): number {
  return 200 - 16 * (lineCount - 1);
}

/** `cardSources[i]` is the data URL of `config.cards[i]`, already scaled to the card size. */
export function buildLayout(config: OgpConfig, cardSources: readonly string[]): OgpElement {
  const slots = CARD_SLOTS[config.cards.length];
  if (slots === undefined) {
    throw new Error(`no layout for ${config.cards.length} cards (CARD_SLOTS in layout.ts)`);
  }
  if (cardSources.length !== config.cards.length) {
    throw new Error(`expected ${config.cards.length} card images, got ${cardSources.length}`);
  }

  const lines = config.lines.map((line, i) =>
    div(
      {
        color: COLORS.line,
        fontSize: line.size,
        fontWeight: 400,
        marginTop: i === 0 ? 20 : 6,
        whiteSpace: 'nowrap',
      },
      line.text,
    ),
  );

  const cards = config.cards.map((card, i) => {
    const [left, top] = slots[i] as readonly [number, number];
    const image: OgpElement = {
      type: 'img',
      props: {
        src: cardSources[i],
        width: CARD_WIDTH,
        height: CARD_HEIGHT,
        style: {
          width: CARD_WIDTH,
          height: CARD_HEIGHT,
          ...(card.pixelated ? { imageRendering: 'pixelated' } : {}),
        },
      },
    };
    return div(
      {
        position: 'absolute',
        left,
        top,
        width: CARD_WIDTH,
        height: CARD_HEIGHT,
        display: 'flex',
        borderRadius: 16,
        border: `3px solid ${COLORS.cardBorder}`,
        overflow: 'hidden',
        boxShadow: '0 18px 40px rgba(0,0,0,0.55)',
        background: COLORS.cardBackground,
      },
      [image],
    );
  });

  const [from, middle, to] = COLORS.background;
  return div(
    {
      width: WIDTH,
      height: HEIGHT,
      display: 'flex',
      position: 'relative',
      backgroundImage: `linear-gradient(135deg, ${from} 0%, ${middle} 50%, ${to} 100%)`,
      fontFamily: FONT_FAMILY,
    },
    [
      div(
        {
          position: 'absolute',
          left: 72,
          top: textTop(config.lines.length),
          display: 'flex',
          flexDirection: 'column',
        },
        [
          div(
            { color: COLORS.title, fontSize: 108, fontWeight: 700, lineHeight: 1.1 },
            config.title,
          ),
          ...lines,
        ],
      ),
      div(
        {
          position: 'absolute',
          left: 72,
          bottom: 56,
          color: COLORS.domain,
          fontSize: 30,
          fontWeight: 700,
        },
        config.domain,
      ),
      ...cards,
    ],
  );
}
