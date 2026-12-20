import { readFileSync, statSync } from 'node:fs';
import { sep } from 'node:path';
import { defineConfig, type Plugin, runnerImport } from 'vite';
import { checkPack, packFiles, resolvePackDir, servedFile, typeOf } from './tools/pack-dir';

// The deploy workflows build PR previews under /pr-<n>/ and production under /.
const base = process.env.VITE_BASE ?? '/';
if (!base.startsWith('/') || !base.endsWith('/')) {
  throw new Error(`VITE_BASE must start and end with "/", got "${base}"`);
}

/** The pack this build uses: `PACK_DIR`, or the sample pack (M4-2, ADR-0032). */
const pack = resolvePackDir(process.env.PACK_DIR);

/**
 * Checks the pack with the game's own loader before a build; a pack with problems stops it. The
 * dev server only reports them (the game shows the same when it loads).
 */
async function packProblems(): Promise<readonly string[]> {
  const { module } = await runnerImport<typeof import('@retro-action-engine/pack')>(
    '@retro-action-engine/pack',
    { configFile: false, logLevel: 'silent' },
  );
  const { errors, warnings } = await checkPack(pack, module.loadPack);
  for (const warning of warnings) console.warn(`[pack] ${warning}`);
  return errors;
}

/** Before a build: a pack with problems stops it. */
function packCheck(): Plugin {
  return {
    name: 'retro-action-engine:pack-check',
    apply: 'build',
    async buildStart() {
      const errors = await packProblems();
      if (errors.length > 0) {
        this.error(
          `the pack at ${pack.dir} has ${errors.length} problem(s):\n${errors.join('\n')}`,
        );
      }
    },
  };
}

/**
 * Serves the pack in dev and copies it into the build at the same URL, so the app loads it the
 * same way in both. Small and local on purpose: no extra dependency for a static copy.
 */
function packAssets(): Plugin {
  return {
    name: 'retro-action-engine:pack',
    configureServer(server) {
      // Vitest starts a server from this config too; the tests load packs themselves.
      if (process.env.VITEST === undefined) {
        void packProblems().then((errors) => {
          for (const error of errors) server.config.logger.error(`[pack] ${error}`);
        });
      }
      const prefix = `${base}${pack.path}`;
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? '').split('?')[0] ?? '';
        if (!url.startsWith(prefix)) return next();
        const file = servedFile(pack, url.slice(prefix.length));
        try {
          if (file === undefined || !statSync(file).isFile()) throw new Error('not a pack file');
          res.setHeader('Content-Type', typeOf(file) ?? 'application/octet-stream');
          res.end(readFileSync(file));
        } catch {
          res.statusCode = 404;
          res.end();
        }
      });
    },
    generateBundle() {
      for (const path of packFiles(pack)) {
        this.emitFile({
          type: 'asset',
          fileName: `${pack.path}${path}`,
          source: readFileSync(`${pack.dir}${path.split('/').join(sep)}`),
        });
      }
    },
  };
}

export default defineConfig({
  base,
  plugins: [packCheck(), packAssets()],
  // Where the app finds the pack (src/index.ts).
  define: { 'import.meta.env.VITE_PACK_PATH': JSON.stringify(pack.path) },
  build: {
    rolldownOptions: {
      output: {
        // Third-party code (Phaser, zod, idb-keyval) in a chunk of its own: it changes far less
        // often than the game code, so a deploy that only changes the game keeps it cached
        // (hashed file names, cached as immutable; ADR-0014).
        codeSplitting: { groups: [{ name: 'vendor', test: /[\\/]node_modules[\\/]/ }] },
      },
    },
  },
});
