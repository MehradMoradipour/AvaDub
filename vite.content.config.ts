import { readFileSync } from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';

const pkgVersion = JSON.parse(
  readFileSync(path.resolve(__dirname, 'package.json'), 'utf8')
).version as string;

/**
 * Builds the content script as a standalone IIFE bundle with zero ESM imports,
 * required by Chrome Manifest V3 content_scripts.
 */
export default defineConfig({
  publicDir: false,
  define: {
    __APP_VERSION__: JSON.stringify(pkgVersion),
  },
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    sourcemap: false,
    target: 'es2022',
    lib: {
      entry: path.resolve(__dirname, 'src/content/content.ts'),
      name: 'AvaDubOverlay',
      formats: ['iife'],
      fileName: () => 'content.js',
    },
  },
});
