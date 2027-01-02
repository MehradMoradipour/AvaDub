/** Starts a real Chromium with a test copy of the built extension. */
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium, type BrowserContext, type Worker } from '@playwright/test';
import { serveVideoPage, YOUTUBE } from './video-page';

const ROOT = path.join(import.meta.dirname, '../..');
const WORK_DIR = path.join(ROOT, '.e2e');
const BUILD = path.join(ROOT, 'dist');
const EXTENSION = path.join(WORK_DIR, 'extension');
/** Browser profile that already holds the downloaded models. */
export const MODELS_PROFILE = path.join(WORK_DIR, 'profile');

// The same key gives the extension the same id on every computer, so the prepared models fit
const KEY = Buffer.from('AvaDub end-to-end tests');
export const EXTENSION_ID = createHash('sha256')
  .update(KEY)
  .digest('hex')
  .slice(0, 32)
  .replace(/./g, (digit) => String.fromCharCode(97 + parseInt(digit, 16)));

export interface Browser {
  context: BrowserContext;
  background: Worker;
  /** Address of the debugging port, for the pages that Playwright does not list. */
  debugUrl: string;
  close(): Promise<void>;
}

/**
 * Copies the build. The copy has what a person would allow with a click: the address of the test
 * page and the download folder.
 */
export function prepareExtension(): void {
  const manifestPath = path.join(BUILD, 'manifest.json');
  if (!existsSync(manifestPath)) throw new Error('No build found. Run "npm run build" first.');
  rmSync(EXTENSION, { recursive: true, force: true });
  cpSync(BUILD, EXTENSION, { recursive: true });
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    key?: string;
    host_permissions: string[];
    permissions: string[];
    optional_permissions?: string[];
  };
  manifest.key = KEY.toString('base64');
  manifest.host_permissions.push(`${YOUTUBE}/*`);
  manifest.permissions.push(...(manifest.optional_permissions ?? []));
  delete manifest.optional_permissions;
  writeFileSync(path.join(EXTENSION, 'manifest.json'), JSON.stringify(manifest, null, 2));
}

/** Makes the browser load the background code of this build instead of a stored older one. */
function forgetBackground(profile: string): void {
  for (const name of ['Database', 'ScriptCache']) {
    rmSync(path.join(profile, 'Default/Service Worker', name), { recursive: true, force: true });
  }
  const preferences = path.join(profile, 'Default/Preferences');
  if (!existsSync(preferences)) return;
  const stored = readFileSync(preferences, 'utf8');
  writeFileSync(
    preferences,
    stored.replace(/"service_worker_registration_info":\{[^}]*\},?/, '')
  );
}

/** Uses the given profile, or a new one that is removed at the end. */
export async function openBrowser(profile?: string, withModels = false): Promise<Browser> {
  const directory = profile ?? mkdtempSync(path.join(tmpdir(), 'avadub-e2e-'));
  if (withModels) cpSync(MODELS_PROFILE, directory, { recursive: true });
  forgetBackground(directory);
  const portFile = path.join(directory, 'DevToolsActivePort');
  rmSync(portFile, { force: true });

  const context = await chromium.launchPersistentContext(directory, {
    channel: 'chromium',
    viewport: { width: 1100, height: 760 },
    locale: 'en-US',
    permissions: ['clipboard-read', 'clipboard-write'],
    ignoreDefaultArgs: ['--mute-audio'],
    args: [
      `--disable-extensions-except=${EXTENSION}`,
      `--load-extension=${EXTENSION}`,
      // Stands for the click on the toolbar button that allows AvaDub to hear a tab
      `--allowlisted-extension-id=${EXTENSION_ID}`,
      '--autoplay-policy=no-user-gesture-required',
      '--remote-debugging-port=0',
    ],
  });
  await serveVideoPage(context);
  const background = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  const [port, address] = readFileSync(portFile, 'utf8').split('\n');
  return {
    context,
    background,
    debugUrl: `ws://127.0.0.1:${port}${address}`,
    close: async () => {
      await context.close();
      if (!profile) rmSync(directory, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}
