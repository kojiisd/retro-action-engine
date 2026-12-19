// Writes the gallery's OGP image (apps/gallery/public/ogp.png, 1200x630 PNG) from
// scripts/ogp/ogp.json and the card images. Run by hand when the games on the list, their
// images or the texts change. The texts are public: the owner confirms them, and the meta tags in
// apps/gallery/index.html (description, og:image:alt) should say the same.
//
// satori (HTML/CSS to SVG) and sharp (SVG to PNG, image scaling) are not dependencies of this
// repository. Install the pinned versions into a temporary directory and pass it with --tools:
//
//   TOOLS="$(mktemp -d)"
//   npm install --prefix "$TOOLS" --ignore-scripts --no-audit --no-fund satori@0.65.0 sharp@0.35.6
//   node scripts/ogp/src/build-ogp.ts --tools "$TOOLS"
//
// Options: --config <ogp.json> (default scripts/ogp/ogp.json), --out <png> (default
// apps/gallery/public/ogp.png). Relative paths are from the repository root. The font
// (Noto Sans JP) is fetched from Google Fonts on every run (fonts.ts).
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { charsOf, parseOgpConfig } from './config.ts';
import { FONT_WEIGHTS, fetchFont } from './fonts.ts';
import {
  buildLayout,
  CARD_HEIGHT,
  CARD_WIDTH,
  FONT_FAMILY,
  HEIGHT,
  type OgpElement,
  WIDTH,
} from './layout.ts';

/** Exact versions, so that the same inputs give the same image. */
export const TOOL_VERSIONS = { satori: '0.65.0', sharp: '0.35.6' } as const;

interface SharpImage {
  resize(width: number, height: number, options: { kernel: string; fit: string }): SharpImage;
  png(options?: { compressionLevel: number }): SharpImage;
  toBuffer(): Promise<Buffer>;
}
type Sharp = (input: string | Buffer) => SharpImage;
type Satori = (
  element: OgpElement,
  options: {
    width: number;
    height: number;
    fonts: { name: string; data: ArrayBuffer; weight: number; style: 'normal' }[];
  },
) => Promise<string>;

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const installHint = `npm install --prefix <dir> --ignore-scripts satori@${TOOL_VERSIONS.satori} sharp@${TOOL_VERSIONS.sharp}`;

/** Loads a package from the --tools directory; both ship CommonJS, whose export lands on default. */
async function loadTool(tools: string, name: keyof typeof TOOL_VERSIONS): Promise<unknown> {
  const require = createRequire(join(tools, 'package.json'));
  let version: string;
  try {
    const manifest = join(tools, 'node_modules', name, 'package.json');
    version = JSON.parse(readFileSync(manifest, 'utf8')).version;
  } catch {
    throw new Error(`${name} is not installed in ${tools}. Run: ${installHint}`);
  }
  if (version !== TOOL_VERSIONS[name]) {
    throw new Error(
      `${name} ${version} in ${tools}, expected ${TOOL_VERSIONS[name]}. Run: ${installHint}`,
    );
  }
  const module = await import(pathToFileURL(require.resolve(name)).href);
  for (const candidate of [module.default?.default, module.default, module]) {
    if (typeof candidate === 'function') return candidate;
  }
  throw new Error(`${name}: no function export`);
}

const { values } = parseArgs({
  options: {
    tools: { type: 'string' },
    config: { type: 'string', default: 'scripts/ogp/ogp.json' },
    out: { type: 'string', default: 'apps/gallery/public/ogp.png' },
  },
});
if (values.tools === undefined) {
  throw new Error(
    `usage: build-ogp.ts --tools <dir> [--config <ogp.json>] [--out <png>]\n${installHint}`,
  );
}
const tools = resolve(values.tools);
const satori = (await loadTool(tools, 'satori')) as Satori;
const sharp = (await loadTool(tools, 'sharp')) as Sharp;

const config = parseOgpConfig(JSON.parse(readFileSync(resolve(repoRoot, values.config), 'utf8')));

const cardSources = await Promise.all(
  config.cards.map(async (card) => {
    const png = await sharp(join(repoRoot, card.image))
      .resize(CARD_WIDTH, CARD_HEIGHT, {
        kernel: card.pixelated ? 'nearest' : 'lanczos3',
        fit: 'cover',
      })
      .png()
      .toBuffer();
    return `data:image/png;base64,${png.toString('base64')}`;
  }),
);

const text = charsOf(config);
const fonts = await Promise.all(
  FONT_WEIGHTS.map(async (weight) => ({
    name: FONT_FAMILY,
    data: await fetchFont(weight, text),
    weight,
    style: 'normal' as const,
  })),
);

const svg = await satori(buildLayout(config, cardSources), { width: WIDTH, height: HEIGHT, fonts });
const png = await sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toBuffer();
const out = resolve(repoRoot, values.out);
writeFileSync(out, png);
console.log(`[ogp] ${out}: ${WIDTH}x${HEIGHT}, ${png.length} bytes`);
