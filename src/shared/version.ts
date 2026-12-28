declare const __APP_VERSION__: string | undefined;

/**
 * Single source of truth for AvaDub's running version:
 * - At runtime inside Chrome/Brave, reads chrome.runtime.getManifest().version
 * - At compile time (and in tests/workers), Vite injects __APP_VERSION__ from package.json
 * Never hardcode version numbers anywhere else in src/.
 */
export function getAppVersion(): string {
  if (typeof chrome !== 'undefined' && chrome.runtime?.getManifest) {
    const manifestVersion = chrome.runtime.getManifest().version;
    if (manifestVersion) return manifestVersion;
  }
  return typeof __APP_VERSION__ === 'string' && __APP_VERSION__ ? __APP_VERSION__ : '0.0.0-dev';
}

export const APP_VERSION: string = getAppVersion();
