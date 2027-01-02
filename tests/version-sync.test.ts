import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_VERSION, getAppVersion } from '../src/shared/version';

describe('Single-source-of-truth versioning', () => {
  const root = process.cwd();
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
    version: string;
  };
  const manifest = JSON.parse(
    fs.readFileSync(path.join(root, 'public/manifest.json'), 'utf8')
  ) as { version: string };

  it('keeps package.json, public/manifest.json, and APP_VERSION strictly identical', () => {
    expect(pkg.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(manifest.version).toBe(pkg.version);
    expect(APP_VERSION).toBe(pkg.version);
    expect(getAppVersion()).toBe(pkg.version);
  });

  it('has zero hardcoded stale version numbers in popup or cloud adapters', () => {
    const popupTs = fs.readFileSync(path.join(root, 'src/pages/settings/settings.ts'), 'utf8');
    const popupHtml = fs.readFileSync(path.join(root, 'src/pages/settings/settings.html'), 'utf8');
    const cloudTs = fs.readFileSync(path.join(root, 'src/engines/online/cloud-providers.ts'), 'utf8');

    expect(popupTs).not.toContain("'0.1.0'");
    expect(popupTs).not.toContain("'0.2.0'");
    expect(popupHtml).not.toContain('v0.2.0');
    expect(cloudTs).not.toContain('0.1.0');
  });
});
