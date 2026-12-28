import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

async function main() {
  const root = process.cwd();
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  const releaseDir = path.join(root, 'release');
  await fs.mkdir(releaseDir, { recursive: true });

  const zipName = `avadub-chrome-v${pkg.version}.zip`;
  const zipPath = path.join(releaseDir, zipName);
  const distDir = path.join(root, 'dist');
  await fs.rm(zipPath, { force: true });

  if (process.platform === 'win32') {
    const escapedSrc = path.join(distDir, '*').replace(/'/g, "''");
    const escapedDst = zipPath.replace(/'/g, "''");
    execFileSync(
      'powershell',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Compress-Archive -Path '${escapedSrc}' -DestinationPath '${escapedDst}' -Force`,
      ],
      { stdio: 'inherit' }
    );
  } else {
    execFileSync('zip', ['-r', '-q', zipPath, '.'], {
      cwd: distDir,
      stdio: 'inherit',
    });
  }

  const stat = await fs.stat(zipPath);
  const sizeMB = (stat.size / (1024 * 1024)).toFixed(2);
  console.log(`Packaged ${zipPath} (${sizeMB} MB)`);
}

main().catch((err) => {
  console.error('Packaging failed:', err);
  process.exit(1);
});
