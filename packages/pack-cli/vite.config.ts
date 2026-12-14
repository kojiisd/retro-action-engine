import { defineConfig } from 'vite';

// The CLI is bundled into one Node script (`dist/bin/main.js`) with Vite's SSR build: the
// workspace packages export TypeScript sources, which Node cannot run as they are. Everything is
// bundled (`noExternal`), so the script needs no node_modules next to it; only node: built-ins
// stay imports. `dist/bin` keeps the bundle apart from the declarations `tsc -b` writes to `dist`.
export default defineConfig({
  build: {
    ssr: 'src/main.ts',
    outDir: 'dist/bin',
    emptyOutDir: true,
    target: 'node22',
  },
  ssr: { noExternal: true },
});
