import fs from 'node:fs/promises';
import path from 'node:path';

const distDir = path.resolve(process.cwd(), 'dist');

async function assertExists(relPath) {
  const full = path.join(distDir, relPath);
  try {
    const stat = await fs.stat(full);
    if (stat.size === 0) {
      throw new Error(`File is empty: ${relPath}`);
    }
  } catch (err) {
    throw new Error(`Missing required dist file: ${relPath} (${err.message})`);
  }
}

async function main() {
  const pkg = JSON.parse(await fs.readFile(path.resolve(process.cwd(), 'package.json'), 'utf8'));
  const pubManifest = JSON.parse(
    await fs.readFile(path.resolve(process.cwd(), 'public/manifest.json'), 'utf8')
  );
  const manifestPath = path.join(distDir, 'manifest.json');
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));

  if (manifest.manifest_version !== 3) {
    throw new Error('manifest_version must be 3');
  }
  if (manifest.version !== pkg.version || pubManifest.version !== pkg.version) {
    throw new Error(
      `Version mismatch: package.json=${pkg.version}, public/manifest.json=${pubManifest.version}, dist/manifest.json=${manifest.version}. Run "npm run version:bump -- ${pkg.version}".`
    );
  }

  const requiredFiles = [
    'manifest.json',
    'LICENSE',
    'THIRD_PARTY_LICENSES.md',
    'quick.html',
    'popup.html',
    'offscreen.html',
    'ai-worker.js',
    'speaker-worker.js',
    'service-worker.js',
    'content.js',
    'yt-bridge.js',
    'audio-processor.js',
    'icons/icon-16.png',
    'icons/icon-32.png',
    'icons/icon-48.png',
    'icons/icon-128.png',
    'icons/logo.svg',
    'wasm/transformers/ort-wasm-simd-threaded.asyncify.mjs',
    'wasm/transformers/ort-wasm-simd-threaded.asyncify.wasm',
    'wasm/ort/ort-wasm-simd-threaded.mjs',
    'wasm/ort/ort-wasm-simd-threaded.wasm',
    'wasm/piper_phonemize.js',
    'wasm/piper_phonemize.wasm',
    'wasm/piper_phonemize.data',
    'wasm/translator.wasm',
    'models/en-fa/model.enfa.intgemm.alphas.bin.gz',
    'models/en-fa/vocab.enfa.spm.gz',
    'models/en-fa/lex.50.50.enfa.s2t.bin.gz',
  ];

  for (const file of requiredFiles) {
    await assertExists(file);
  }

  // Ensure content.js has no top-level ES module imports (MV3 content script rule)
  const contentJs = await fs.readFile(path.join(distDir, 'content.js'), 'utf8');
  if (/^\s*import\s+/m.test(contentJs)) {
    throw new Error('dist/content.js contains top-level ES import statements');
  }

  // Ensure no hardcoded external CDN script URLs snuck into extension HTML pages
  for (const htmlFile of ['quick.html', 'popup.html', 'offscreen.html']) {
    const html = await fs.readFile(path.join(distDir, htmlFile), 'utf8');
    if (/https?:\/\/(cdn\.|cdnjs\.|unpkg\.)/i.test(html)) {
      throw new Error(`${htmlFile} references external CDN URLs (blocked by MV3 CSP)`);
    }
  }

  console.log(`AvaDub dist verification passed (${requiredFiles.length} required files verified).`);
}

main().catch((err) => {
  console.error('Dist verification failed:', err.message);
  process.exit(1);
});
