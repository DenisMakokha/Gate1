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
    // The kit lives outside this folder; the development server may hand it out
    fs: { allow: [here, kit] },
  },
});
