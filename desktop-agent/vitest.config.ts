import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const here = path.dirname(fileURLToPath(import.meta.url));

// Two kinds of tests run from here, as two projects: the main process's (src and the scripts
// of a release, in node) and the window's (renderer/src, in a document). Both are run with: npm test
export default defineConfig({
  esbuild: { jsx: 'automatic' },
  resolve: {
    // The kit lives in web-dashboard/src/ui (docs/upgrade/08); one React for every file, its own
    alias: { '@gate1/ui': path.resolve(here, '../web-dashboard/src/ui/index.js') },
    dedupe: ['react', 'react-dom', 'react/jsx-runtime'],
  },
  test: {
    projects: [
      { extends: true, test: { name: 'main', environment: 'node', include: ['src/**/*.test.ts', 'scripts/**/*.test.mjs'], restoreMocks: true } },
      {
        extends: true,
        test: {
          name: 'window',
          environment: 'jsdom',
          include: ['renderer/src/**/*.test.{ts,tsx}'],
          restoreMocks: true,
          // A file's first test opens the document and loads the kit; with every file running at
          // once that can take longer than the usual five seconds, while the tests themselves take
          // milliseconds
          testTimeout: 30_000,
        },
      },
    ],
  },
});
