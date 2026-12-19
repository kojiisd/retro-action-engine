/**
 * The content of the OGP image (scripts/ogp/ogp.json): the texts and the card images. The design
 * (colors, sizes, positions) is in layout.ts.
 */

export interface OgpLine {
  readonly text: string;
  /** Font size in px. */
  readonly size: number;
}

export interface OgpCard {
  /** Path from the repository root, e.g. "apps/gallery/public/images/2dsample.png". */
  readonly image: string;
  /** Pixel art: scaled with nearest neighbour instead of a smoothing filter. */
  readonly pixelated: boolean;
}

export interface OgpConfig {
  readonly title: string;
  /** Lines under the title, top to bottom. */
  readonly lines: readonly OgpLine[];
  readonly domain: string;
  /** Screenshots on the right, back to front (the last one is drawn on top). */
  readonly cards: readonly OgpCard[];
}

export const MAX_LINES = 3;
export const MAX_CARDS = 2;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const nonEmpty = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== '';

/** Validates ogp.json. Throws one error that lists every problem. */
export function parseOgpConfig(json: unknown): OgpConfig {
  const problems: string[] = [];
  if (!isObject(json)) {
    throw new Error('ogp.json: must be an object');
  }
  if (!nonEmpty(json.title)) problems.push('title: must be a non-empty string');
  if (!nonEmpty(json.domain)) problems.push('domain: must be a non-empty string');

  const lines = Array.isArray(json.lines) ? json.lines : [];
  if (!Array.isArray(json.lines) || lines.length < 1 || lines.length > MAX_LINES) {
    problems.push(`lines: must be an array of 1 to ${MAX_LINES} lines`);
  }
  lines.forEach((line, i) => {
    if (!isObject(line) || !nonEmpty(line.text)) {
      problems.push(`lines[${i}].text: must be a non-empty string`);
    }
    if (!isObject(line) || !Number.isInteger(line.size) || (line.size as number) <= 0) {
      problems.push(`lines[${i}].size: must be a positive integer`);
    }
  });

  const cards = Array.isArray(json.cards) ? json.cards : [];
  if (!Array.isArray(json.cards) || cards.length < 1 || cards.length > MAX_CARDS) {
    problems.push(`cards: must be an array of 1 to ${MAX_CARDS} cards (add a layout in layout.ts)`);
  }
  cards.forEach((card, i) => {
    if (!isObject(card) || !nonEmpty(card.image)) {
      problems.push(`cards[${i}].image: must be a non-empty string`);
    } else if (card.image.startsWith('/') || card.image.split('/').includes('..')) {
      problems.push(`cards[${i}].image: must be a path inside the repository, got "${card.image}"`);
    }
    if (!isObject(card) || typeof card.pixelated !== 'boolean') {
      problems.push(`cards[${i}].pixelated: must be true or false`);
    }
  });

  if (problems.length > 0) {
    throw new Error(`ogp.json:\n${problems.map((p) => `  ${p}`).join('\n')}`);
  }
  return json as unknown as OgpConfig;
}

/** Every character the image draws, once each, for the font subset. */
export function charsOf(config: OgpConfig): string {
  const text = [config.title, config.domain, ...config.lines.map((line) => line.text)].join('');
  return [...new Set(text)].sort().join('');
}
