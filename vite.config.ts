import { defineConfig } from 'vite';

// A relative base means the site works under any GitHub Pages repository name.
export default defineConfig({
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 900, assetsInlineLimit: 0 },
});
