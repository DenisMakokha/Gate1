import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
// The kit and its words are the dashboard's (web-dashboard/src), read from where they are
const kit = path.resolve(here, '../../web-dashboard/src');

export default defineConfig({
  plugins: [react()],
  root: here,
  base: './',
  resolve: {
    // The kit is outside this folder and would bring its own copy of React; one copy, or hooks
    // break at runtime. Resolved from here for every file, the kit's included.
    dedupe: ['react', 'react-dom', 'react/jsx-runtime', 'lucide-react'],
    alias: {
      '@gate1/ui': path.join(kit, 'ui', 'index.js'),
      '@gate1/messages': path.join(kit, 'messages', 'index.js'),
    },
  },
  build: {
    outDir: path.resolve(here, '../dist/renderer'),
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    strictPort: true,
    // The kit lives outside this folder, and so do the tag form's rules the window reads (src/core/tagging);
    // the development server may hand both out
    fs: { allow: [here, kit, path.resolve(here, '../src')] },
  },
});
