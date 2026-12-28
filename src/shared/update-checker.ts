export const GITHUB_RELEASES_API_URL =
  'https://api.github.com/repos/MehradMoradipour/AvaDub/releases/latest';
export const GITHUB_RELEASES_PAGE_URL =
  'https://github.com/MehradMoradipour/AvaDub/releases/latest';
export const GITHUB_RELEASE_TAG_BASE =
  'https://github.com/MehradMoradipour/AvaDub/releases/tag/v';

const UPDATE_CACHE_KEY = 'avadub_release_check_v1';
const LAST_SEEN_VERSION_KEY = 'avadub_last_seen_version_v1';
const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes (fast detection, well below GitHub 60 req/hr cap)

export interface ReleaseUpdateInfo {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  releaseUrl: string;
  downloadUrl: string;
  checkedAt: number;
}

export interface JustUpdatedInfo {
  previousVersion: string;
  currentVersion: string;
  releaseNotesUrl: string;
}

interface GitHubReleaseAsset {
  name?: string;
  browser_download_url?: string;
}

interface GitHubReleaseResponse {
  tag_name?: string;
  html_url?: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: GitHubReleaseAsset[];
}

function parseSemverParts(raw: string): [number, number, number] | null {
  const cleaned = raw.trim().replace(/^v/i, '').split('-')[0];
  const match = cleaned.match(/^(\d+)\.(\d+)(?:\.(\d+))?$/);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)];
}

/**
 * Compares two semver strings (`a` vs `b`).
 * Returns 1 if a > b, -1 if a < b, 0 if equal or unparseable.
 */
export function compareSemver(a: string, b: string): -1 | 0 | 1 {
  const pa = parseSemverParts(a);
  const pb = parseSemverParts(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i++) {
    if (pa[i] > pb[i]) return 1;
    if (pa[i] < pb[i]) return -1;
  }
  return 0;
}

/**
 * Extracts the direct Chrome extension `.zip` download URL from a GitHub Release payload,
 * falling back to the release's web page URL.
 */
export function extractReleaseDownloadUrl(payload: GitHubReleaseResponse): {
  releaseUrl: string;
  downloadUrl: string;
} {
  const releaseUrl = payload.html_url || GITHUB_RELEASES_PAGE_URL;
  const zipAsset = (payload.assets ?? []).find(
    (a) =>
      typeof a.name === 'string' &&
      a.name.endsWith('.zip') &&
      typeof a.browser_download_url === 'string' &&
      a.browser_download_url.startsWith('https://')
  );
  return {
    releaseUrl,
    downloadUrl: zipAsset?.browser_download_url || releaseUrl,
  };
}

/**
 * Checks GitHub Releases for a newer version of AvaDub.
 * Caches results for 30 minutes in `chrome.storage.local` unless `forceRefresh` is true.
 * Never throws on network/offline errors — returns null silently if unreachable.
 */
export async function checkLatestGitHubRelease(
  currentVersion: string,
  forceRefresh = false
): Promise<ReleaseUpdateInfo | null> {
  if (!forceRefresh && typeof chrome !== 'undefined' && chrome.storage?.local) {
    try {
      const stored = await chrome.storage.local.get(UPDATE_CACHE_KEY);
      const cached = stored[UPDATE_CACHE_KEY] as ReleaseUpdateInfo | undefined;
      if (
        cached &&
        cached.currentVersion === currentVersion &&
        Date.now() - cached.checkedAt < CACHE_TTL_MS
      ) {
        return cached;
      }
    } catch {
      // Ignore storage read errors
    }
  }

  try {
    const res = await fetch(GITHUB_RELEASES_API_URL, {
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (!res.ok) return null;

    const data = (await res.json()) as GitHubReleaseResponse;
    if (!data.tag_name || data.draft) return null;

    const latestVersion = data.tag_name.replace(/^v/i, '');
    const updateAvailable = compareSemver(latestVersion, currentVersion) > 0;
    const { releaseUrl, downloadUrl } = extractReleaseDownloadUrl(data);

    const info: ReleaseUpdateInfo = {
      currentVersion,
      latestVersion,
      updateAvailable,
      releaseUrl,
      downloadUrl,
      checkedAt: Date.now(),
    };

    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      try {
        await chrome.storage.local.set({ [UPDATE_CACHE_KEY]: info });
      } catch {
        // Ignore storage write errors
      }
    }

    return info;
  } catch {
    return null;
  }
}

/**
 * Detects whether the extension was just upgraded since the user last opened it,
 * so the UI can show a clean "Updated to vX.Y.Z ✓" confirmation banner.
 */
export async function checkJustUpdated(
  currentVersion: string
): Promise<JustUpdatedInfo | null> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return null;
  try {
    const stored = await chrome.storage.local.get(LAST_SEEN_VERSION_KEY);
    const lastSeen = stored[LAST_SEEN_VERSION_KEY] as string | undefined;
    if (!lastSeen) {
      await chrome.storage.local.set({ [LAST_SEEN_VERSION_KEY]: currentVersion });
      return null;
    }
    if (compareSemver(currentVersion, lastSeen) > 0) {
      return {
        previousVersion: lastSeen,
        currentVersion,
        releaseNotesUrl: `${GITHUB_RELEASE_TAG_BASE}${currentVersion}`,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export async function acknowledgeCurrentVersion(currentVersion: string): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
  try {
    await chrome.storage.local.set({ [LAST_SEEN_VERSION_KEY]: currentVersion });
  } catch {
    // Ignore storage errors
  }
}

/**
 * Triggers the smoothest update flow allowed by Chrome/Brave:
 * - On Chrome Web Store builds (`update_url` present), requests a silent automatic update check.
 * - On unpacked GitHub Release builds, starts the direct `.zip` download cleanly in a new tab.
 */
export async function triggerExtensionUpdate(
  info: ReleaseUpdateInfo
): Promise<'store-auto' | 'zip-download'> {
  if (typeof chrome !== 'undefined' && chrome.runtime?.getManifest) {
    const manifest = chrome.runtime.getManifest() as chrome.runtime.Manifest & {
      update_url?: string;
    };
    if (manifest.update_url && typeof chrome.runtime.requestUpdateCheck === 'function') {
      try {
        await chrome.runtime.requestUpdateCheck();
        return 'store-auto';
      } catch {
        // Fall back to direct ZIP download
      }
    }
  }

  if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
    await chrome.tabs.create({ url: info.downloadUrl });
  } else if (typeof window !== 'undefined') {
    window.open(info.downloadUrl, '_blank', 'noopener,noreferrer');
  }
  return 'zip-download';
}
