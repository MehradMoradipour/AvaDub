import { describe, expect, it } from 'vitest';
import {
  acknowledgeCurrentVersion,
  checkJustUpdated,
  compareSemver,
  extractReleaseDownloadUrl,
  GITHUB_RELEASES_PAGE_URL,
} from '../src/shared/update-checker';

describe('GitHub Release update checker', () => {
  it('compares semantic versions accurately with or without leading v', () => {
    expect(compareSemver('0.2.1', '0.2.0')).toBe(1);
    expect(compareSemver('v0.3.0', '0.2.9')).toBe(1);
    expect(compareSemver('1.0.0', '0.9.9')).toBe(1);
    expect(compareSemver('0.10.0', '0.9.0')).toBe(1);
    expect(compareSemver('v0.2.0', '0.2.0')).toBe(0);
    expect(compareSemver('0.2.0', 'v0.2.1')).toBe(-1);
    expect(compareSemver('invalid', '0.2.0')).toBe(0);
  });

  it('extracts direct .zip asset download URL and falls back to html_url', () => {
    const withZip = extractReleaseDownloadUrl({
      html_url: 'https://github.com/MehradMoradipour/AvaDub/releases/tag/v0.3.0',
      assets: [
        {
          name: 'SHA256SUMS.txt',
          browser_download_url: 'https://github.com/MehradMoradipour/AvaDub/releases/download/v0.3.0/SHA256SUMS.txt',
        },
        {
          name: 'avadub-chrome-v0.3.0.zip',
          browser_download_url: 'https://github.com/MehradMoradipour/AvaDub/releases/download/v0.3.0/avadub-chrome-v0.3.0.zip',
        },
      ],
    });
    expect(withZip.downloadUrl).toContain('avadub-chrome-v0.3.0.zip');
    expect(withZip.releaseUrl).toContain('tag/v0.3.0');

    const fallback = extractReleaseDownloadUrl({});
    expect(fallback.downloadUrl).toBe(GITHUB_RELEASES_PAGE_URL);
  });

  it('detects post-update version transition once and clears after acknowledgement', async () => {
    const mem: Record<string, unknown> = {};
    (globalThis as unknown as { chrome: unknown }).chrome = {
      storage: {
        local: {
          get: async (k: string) => ({ [k]: mem[k] }),
          set: async (obj: Record<string, unknown>) => Object.assign(mem, obj),
        },
      },
    };

    // First install records version silently (no post-update banner)
    expect(await checkJustUpdated('0.2.0')).toBeNull();
    // Upgrade 0.2.0 -> 0.3.0 triggers post-update banner!
    const upgraded = await checkJustUpdated('0.3.0');
    expect(upgraded?.previousVersion).toBe('0.2.0');
    expect(upgraded?.currentVersion).toBe('0.3.0');
    // After user dismisses, banner does not repeat
    await acknowledgeCurrentVersion('0.3.0');
    expect(await checkJustUpdated('0.3.0')).toBeNull();
  });
});
