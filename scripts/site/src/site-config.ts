/**
 * site.json at the repository root lists what https://<site>/ shows: the gallery page at the top
 * and each game under play/<slug>/. Changing a game's URL means changing its slug here only.
 */

/** Apps that can serve a game, and the workspace package that builds each. */
export const GAME_APPS = { player: '@retro-action-engine/player' } as const;
export type GameApp = keyof typeof GAME_APPS;

export const GALLERY_PACKAGE = '@retro-action-engine/gallery';

/** Path segment under which every game lives: <base>play/<slug>/. */
export const PLAY_SEGMENT = 'play';

interface GameCommon {
  readonly slug: string;
  readonly title: string;
  readonly description: string;
  /** Image path relative to the gallery's base, e.g. images/foo.svg. With `imageAlt`, or neither. */
  readonly image?: string;
  readonly imageAlt?: string;
  /** Shown in the gallery. False keeps the game's place (and URL) without a card. */
  readonly listed: boolean;
}

/** A game built here by `pnpm site:build`, into play/<slug>/. */
export interface BuiltGame extends GameCommon {
  readonly kind: 'built';
  readonly app: GameApp;
}

/**
 * A game built and uploaded by another repository's CI, to play/<slug>/ of the production site
 * only (ADR-0014). Not built here; the production deploy never deletes under its path.
 */
export interface ExternalGame extends GameCommon {
  readonly kind: 'external';
}

export type GameEntry = BuiltGame | ExternalGame;

/** A link at the foot of the gallery, to a page outside the site (https only). */
export interface PageLink {
  readonly label: string;
  readonly url: string;
}

export interface SiteConfig {
  readonly page: {
    readonly title: string;
    readonly heading: string;
    readonly lead: string;
    readonly links: readonly PageLink[];
  };
  readonly games: readonly GameEntry[];
}

// Lower-case letters, digits and single hyphens. "pr-" is reserved for PR previews (ADR-0014).
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const IMAGE_PATTERN = /^images\/[a-z0-9][a-z0-9._-]*\.(svg|png|jpg|webp)$/;

export class SiteConfigError extends Error {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(`Invalid site.json:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    this.name = 'SiteConfigError';
    this.problems = problems;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(source: Record<string, unknown>, key: string, path: string, problems: string[]) {
  const value = source[key];
  if (typeof value !== 'string' || value.trim() === '') {
    problems.push(`${path} is required and must be a non-empty string`);
    return '';
  }
  return value;
}

export function parseSiteConfig(raw: unknown): SiteConfig {
  const problems: string[] = [];
  const root = isRecord(raw) ? raw : {};
  const pageRaw = isRecord(root.page) ? root.page : {};
  if (!isRecord(root.page)) problems.push('page is required and must be an object');
  const page = {
    title: text(pageRaw, 'title', 'page.title', problems),
    heading: text(pageRaw, 'heading', 'page.heading', problems),
    lead: text(pageRaw, 'lead', 'page.lead', problems),
    links: [] as PageLink[],
  };
  if (pageRaw.links !== undefined) {
    if (!Array.isArray(pageRaw.links)) {
      problems.push('page.links must be an array');
    } else {
      pageRaw.links.forEach((entry: unknown, index: number) => {
        const path = `page.links[${index}]`;
        const link = isRecord(entry) ? entry : {};
        const label = text(link, 'label', `${path}.label`, problems);
        const url = text(link, 'url', `${path}.url`, problems);
        let ok = false;
        try {
          const parsed = new URL(url);
          ok = parsed.protocol === 'https:' && parsed.username === '' && parsed.password === '';
        } catch {
          ok = false;
        }
        if (url && !ok) problems.push(`${path}.url "${url}" must be an https URL`);
        if (label && ok) page.links.push({ label, url });
      });
    }
  }

  const games: GameEntry[] = [];
  if (!Array.isArray(root.games) || root.games.length === 0) {
    problems.push('games is required and must be a non-empty array');
  } else {
    const seen = new Set<string>();
    root.games.forEach((entry: unknown, index: number) => {
      const path = `games[${index}]`;
      const game = isRecord(entry) ? entry : {};
      const slug = text(game, 'slug', `${path}.slug`, problems);
      if (slug && !SLUG_PATTERN.test(slug)) {
        problems.push(`${path}.slug "${slug}" must be lower-case letters, digits and hyphens`);
      }
      if (slug.startsWith('pr-')) {
        problems.push(`${path}.slug "${slug}" must not start with "pr-" (reserved for previews)`);
      }
      // One slug, one directory: a built game and an external one can never share play/<slug>/.
      if (slug && seen.has(slug)) problems.push(`${path}.slug "${slug}" is used twice`);
      seen.add(slug);

      const external = game.external;
      if (external !== undefined && external !== true) {
        problems.push(`${path}.external must be true when present`);
      }
      let app = '';
      if (external === true) {
        if (game.app !== undefined) {
          problems.push(`${path} must have either app or "external": true, not both`);
        }
      } else {
        app = text(game, 'app', `${path}.app`, problems);
        if (app && !Object.hasOwn(GAME_APPS, app)) {
          problems.push(`${path}.app "${app}" must be one of ${Object.keys(GAME_APPS).join(', ')}`);
        }
      }

      const hasImage = game.image !== undefined;
      const hasAlt = game.imageAlt !== undefined;
      if (hasImage !== hasAlt)
        problems.push(`${path} must have both image and imageAlt, or neither`);
      const image = hasImage ? text(game, 'image', `${path}.image`, problems) : '';
      const imageAlt = hasAlt ? text(game, 'imageAlt', `${path}.imageAlt`, problems) : '';
      if (image && !IMAGE_PATTERN.test(image)) {
        problems.push(
          `${path}.image "${image}" must be a file under images/ (svg, png, jpg, webp)`,
        );
      }

      if (game.listed !== undefined && typeof game.listed !== 'boolean') {
        problems.push(`${path}.listed must be true or false`);
      }
      const common: GameCommon = {
        slug,
        title: text(game, 'title', `${path}.title`, problems),
        description: text(game, 'description', `${path}.description`, problems),
        ...(image && imageAlt ? { image, imageAlt } : {}),
        listed: game.listed !== false,
      };
      games.push(
        external === true
          ? { ...common, kind: 'external' }
          : { ...common, kind: 'built', app: app as GameApp },
      );
    });
    if (games.length > 0 && !games.some((g) => g.kind === 'built')) {
      problems.push('games must include at least one game built here (with app)');
    }
  }

  if (problems.length > 0) throw new SiteConfigError(problems);
  return { page, games };
}

/** Path of a game relative to the site base: play/<slug>/. */
export function gamePath(slug: string): string {
  return `${PLAY_SEGMENT}/${slug}/`;
}

/** Validates the site base: "/" in production, "/pr-<n>/" for previews. */
export function parseSiteBase(value: string | undefined): string {
  const base = value === undefined || value === '' ? '/' : value;
  if (!/^\/(?:[a-z0-9-]+\/)*$/.test(base)) {
    throw new Error(`SITE_BASE must look like "/" or "/pr-12/", got "${base}"`);
  }
  return base;
}

export interface BuildStep {
  readonly packageName: string;
  /** Vite base (public URL prefix) for this build. */
  readonly base: string;
  /** Output directory relative to the site output root. "" is the root. */
  readonly outSubdir: string;
}

/** The gallery goes to the root, each game built here to play/<slug>/, all under the same base. */
export function planSiteBuild(config: SiteConfig, base: string): BuildStep[] {
  return [
    { packageName: GALLERY_PACKAGE, base, outSubdir: '' },
    ...config.games.flatMap((game) =>
      game.kind === 'built'
        ? [
            {
              packageName: GAME_APPS[game.app],
              base: `${base}${gamePath(game.slug)}`,
              outSubdir: gamePath(game.slug),
            },
          ]
        : [],
    ),
  ];
}

/**
 * Where the gallery links to a game. A game built here is relative (play/<slug>/), so a PR
 * preview links to its own copy. An external game lives only at the root of the production site,
 * so it is linked from the root (/play/<slug>/), also from a preview.
 */
export function cardHref(game: GameEntry): string {
  return game.kind === 'built' ? gamePath(game.slug) : `/${gamePath(game.slug)}`;
}

/**
 * Key patterns, relative to the bucket root, that a production deploy must never delete or
 * overwrite: the paths of external games, uploaded by their own repositories (ADR-0014).
 */
export function externalKeyPatterns(config: SiteConfig): string[] {
  return config.games.filter((g) => g.kind === 'external').map((g) => `${gamePath(g.slug)}*`);
}
