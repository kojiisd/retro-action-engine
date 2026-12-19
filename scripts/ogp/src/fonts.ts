/**
 * Noto Sans JP (SIL Open Font License 1.1) from the Google Fonts CSS API, cut down to the
 * characters the image draws (the `text` parameter). Without a browser User-Agent the API answers
 * with TrueType, which satori reads (it does not read WOFF2). The fonts are not kept in the
 * repository.
 */
import { FONT_FAMILY } from './layout.ts';

export const FONT_WEIGHTS = [400, 700] as const;
export type FontWeight = (typeof FONT_WEIGHTS)[number];

export function fontCssUrl(weight: FontWeight, text: string): string {
  const family = FONT_FAMILY.replaceAll(' ', '+');
  return `https://fonts.googleapis.com/css2?family=${family}:wght@${weight}&text=${encodeURIComponent(text)}`;
}

/** The font file URL in the CSS the API returns. Only TrueType is accepted. */
export function parseFontUrl(css: string): string {
  const match = /src:\s*url\(([^)]+)\)\s*format\(['"]?([\w-]+)['"]?\)/.exec(css);
  if (match === null) {
    throw new Error('no font URL in the Google Fonts CSS');
  }
  const [, url, format] = match as unknown as [string, string, string];
  if (format !== 'truetype') {
    throw new Error(`expected a TrueType font, got "${format}"`);
  }
  if (!url.startsWith('https://fonts.gstatic.com/')) {
    throw new Error(`unexpected font host: ${url}`);
  }
  return url;
}

async function fetchOk(url: string): Promise<Response> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`GET ${url}: ${response.status} ${response.statusText}`);
  }
  return response;
}

export async function fetchFont(weight: FontWeight, text: string): Promise<ArrayBuffer> {
  const css = await (await fetchOk(fontCssUrl(weight, text))).text();
  return (await fetchOk(parseFontUrl(css))).arrayBuffer();
}
