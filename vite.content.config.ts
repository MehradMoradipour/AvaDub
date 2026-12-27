import path from 'node:path';
import { defineConfig } from 'vite';

/**
 * Builds the content script as a standalone IIFE bundle with zero ESM imports,
 * required by Chrome Manifest V3 content_scripts.
 */
export default defineConfig({
  publicDir: false,
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    sourcemap: false,
    target: 'es2022',
    lib: {
      entry: path.resolve(__dirname, 'src/content/overlay.ts'),
      name: 'AvaDubOverlay',
      formats: ['iife'],
      fileName: () => 'content.js',
    },
  },
});
