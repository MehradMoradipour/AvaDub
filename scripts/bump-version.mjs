import fs from 'node:fs/promises';
import path from 'node:path';

const SEMVER_RE = /^\d+\.\d+\.\d+$/;

async function main() {
  const nextVersion = (process.argv[2] || '').trim().replace(/^v/i, '');
  if (!SEMVER_RE.test(nextVersion)) {
    console.error('Usage: npm run version:bump -- <X.Y.Z>  (example: npm run version:bump -- 0.3.0)');
    process.exit(1);
  }

  const root = process.cwd();
  const pkgPath = path.join(root, 'package.json');
  const manifestPath = path.join(root, 'public/manifest.json');

  const pkg = JSON.parse(await fs.readFile(pkgPath, 'utf8'));
  const oldVersion = pkg.version;

  pkg.version = nextVersion;
  await fs.writeFile(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');

  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  manifest.version = nextVersion;
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  console.log(`Updated AvaDub version: ${oldVersion} -> ${nextVersion} (package.json + public/manifest.json)`);
  console.log(`Reminder: make sure backup branch exists first -> git branch backup/v${oldVersion}-stable && git push -u origin backup/v${oldVersion}-stable`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
