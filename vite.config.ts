import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { Plugin } from 'vite';
import { defineConfig } from 'vite';

const pkgVersion = JSON.parse(
  readFileSync(path.resolve(__dirname, 'package.json'), 'utf8')
).version as string;

// The runtime files must come from the version of onnxruntime-web that Transformers.js uses
const fromTransformers = createRequire(
  createRequire(import.meta.url).resolve('@huggingface/transformers')
);

function copyLocalWasmRuntimesPlugin(): Plugin {
  return {
    name: 'avadub-copy-local-wasm',
    apply: 'build',
    async closeBundle() {
      const root = process.cwd();
      const wasmOut = path.resolve(root, 'dist/wasm');
      await fs.mkdir(path.join(wasmOut, 'transformers'), { recursive: true });
      await fs.mkdir(path.join(wasmOut, 'ort'), { recursive: true });

      const assetCopies: Array<{ from: string; to: string }> = [
        // Transformers.js ONNX WebGPU/WASM runtime (isolated folder)
        {
          from: fromTransformers.resolve('onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs'),
          to: 'transformers/ort-wasm-simd-threaded.asyncify.mjs',
        },
        {
          from: fromTransformers.resolve('onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm'),
          to: 'transformers/ort-wasm-simd-threaded.asyncify.wasm',
        },
        // onnxruntime-web WASM runtime for Piper TTS (isolated folder)
        {
          from: 'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs',
          to: 'ort/ort-wasm-simd-threaded.mjs',
        },
        {
          from: 'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm',
          to: 'ort/ort-wasm-simd-threaded.wasm',
        },
        // Piper local espeak-ng phonemizer WASM + language data (includes Persian fa)
        {
          from: 'node_modules/@diffusionstudio/piper-wasm/build/piper_phonemize.js',
          to: 'piper_phonemize.js',
        },
        {
          from: 'node_modules/@diffusionstudio/piper-wasm/build/piper_phonemize.wasm',
          to: 'piper_phonemize.wasm',
        },
        {
          from: 'node_modules/@diffusionstudio/piper-wasm/build/piper_phonemize.data',
          to: 'piper_phonemize.data',
        },
      ];

      for (const item of assetCopies) {
        const src = path.resolve(root, item.from);
        const dst = path.join(wasmOut, item.to);
        await fs.copyFile(src, dst);
      }

      // Ship license & third-party attribution notices inside every built extension bundle
      for (const noticeFile of ['LICENSE', 'THIRD_PARTY_LICENSES.md']) {
        await fs.copyFile(path.resolve(root, noticeFile), path.resolve(root, 'dist', noticeFile));
      }

      // Stamp dist/manifest.json version directly from package.json (single source of truth)
      const distManifestPath = path.resolve(root, 'dist/manifest.json');
      const distManifest = JSON.parse(await fs.readFile(distManifestPath, 'utf8'));
      if (distManifest.version !== pkgVersion) {
        distManifest.version = pkgVersion;
        await fs.writeFile(distManifestPath, JSON.stringify(distManifest, null, 2) + '\n', 'utf8');
      }

      // Remove unused hashed .wasm duplicates emitted by Vite into dist/assets/
      const assetsDir = path.resolve(root, 'dist/assets');
      try {
        const entries = await fs.readdir(assetsDir);
        for (const name of entries) {
          if (name.endsWith('.wasm')) {
            await fs.rm(path.join(assetsDir, name), { force: true });
          }
        }
      } catch {
        // Ignore if dist/assets does not exist
      }

      // Flatten the HTML pages to dist root to match manifest.json paths
      for (const entry of [
        { src: 'dist/src/pages/popup/quick.html', dst: 'dist/quick.html' },
        { src: 'dist/src/pages/settings/settings.html', dst: 'dist/popup.html' },
        { src: 'dist/src/offscreen/offscreen.html', dst: 'dist/offscreen.html' },
      ]) {
        const srcPath = path.resolve(root, entry.src);
        const dstPath = path.resolve(root, entry.dst);
        try {
          let html = await fs.readFile(srcPath, 'utf8');
          html = html.replace(/(?:\.\.\/)+/g, './');
          await fs.writeFile(dstPath, html, 'utf8');
        } catch {
          // Ignore if already flattened
        }
      }

      await fs.rm(path.resolve(root, 'dist/src'), { recursive: true, force: true });
    },
  };
}

export default defineConfig({
  base: './',
  publicDir: 'public',
  define: {
    __APP_VERSION__: JSON.stringify(pkgVersion),
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    target: 'es2022',
    rollupOptions: {
      input: {
        quick: path.resolve(__dirname, 'src/pages/popup/quick.html'),
        popup: path.resolve(__dirname, 'src/pages/settings/settings.html'),
        offscreen: path.resolve(__dirname, 'src/offscreen/offscreen.html'),
        'ai-worker': path.resolve(__dirname, 'src/workers/ai-worker.ts'),
        'speaker-worker': path.resolve(__dirname, 'src/workers/speaker-worker.ts'),
        'service-worker': path.resolve(__dirname, 'src/background/service-worker.ts'),
      },
      output: {
        entryFileNames: '[name].js',
        chunkFileNames: 'chunks/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
  plugins: [copyLocalWasmRuntimesPlugin()],
});
