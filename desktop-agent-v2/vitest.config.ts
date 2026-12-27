import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const here = path.dirname(fileURLToPath(import.meta.url));

// Two kinds of tests run from here: the main process's (src, in node) and the window's
// (renderer/src, each file saying jsdom at its top). Both are run with: npm test
export default defineConfig({
  esbuild: { jsx: 'automatic' },
  resolve: {
    // The kit lives in web-dashboard/src/ui (docs/upgrade/08); one React for every file, its own
    alias: { '@gate1/ui': path.resolve(here, '../web-dashboard/src/ui/index.js') },
    dedupe: ['react', 'react-dom', 'react/jsx-runtime'],
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'renderer/src/**/*.test.{ts,tsx}'],
    restoreMocks: true,
  },
});
