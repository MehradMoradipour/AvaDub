import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerUpdateNotifications } from '../src/background/update-notifications';
import { SETTINGS_STORAGE_KEY } from '../src/shared/settings';
import {
  checkLatestGitHubRelease,
  GITHUB_RELEASE_TAG_BASE,
  LAST_ALERT_KEY,
  UPDATE_ALERTS_KEY,
} from '../src/shared/update-checker';

function startupFixture() {
  const values: Record<string, unknown> = {
    [SETTINGS_STORAGE_KEY]: { uiLanguage: 'fa' },
    [UPDATE_ALERTS_KEY]: true,
  };
  let start!: () => Promise<void>;
  let click!: (id: string) => void;
  const contains = vi.fn(async () => true);
  const create = vi.fn((id: string, _options: chrome.notifications.NotificationOptions<true>, done: (id: string) => void) => done(id));
  const tabs = vi.fn(async () => ({}));
  const level = vi.fn((done: (status: string) => void) => done('granted'));
  const fetchRelease = vi.fn(async () => Response.json({ tag_name: 'v0.4.0' }));
  vi.stubGlobal('fetch', fetchRelease);
  vi.stubGlobal('chrome', {
    runtime: {
      getManifest: () => ({ version: '0.3.0' }),
      getURL: (path: string) => 'chrome-extension://test/' + path,
      onStartup: { addListener: (fn: typeof start) => { start = fn; } },
    },
    storage: { local: {
      get: async () => ({ ...values }),
      set: async (patch: object) => Object.assign(values, patch),
    } },
    notifications: {
      getPermissionLevel: level,
      create,
      clear: async () => true,
      onClicked: { addListener: (fn: typeof click) => { click = fn; } },
    },
    tabs: { create: tabs },
    permissions: { contains },
  });
  registerUpdateNotifications();
  return { values, start, click, contains, level, create, tabs, fetchRelease };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('browser startup release notification', () => {
  it('does not contact GitHub without opt-in and both permissions', async () => {
    const { values, start, fetchRelease, contains, level } = startupFixture();
    delete values[UPDATE_ALERTS_KEY];
    await start();
    values[UPDATE_ALERTS_KEY] = true;
    contains.mockResolvedValueOnce(false);
    await start();
    level.mockImplementationOnce((done) => done('denied'));
    await start();
    expect(fetchRelease).not.toHaveBeenCalled();
  });

  it.each([
    { tag_name: 'v0.3.0' }, { tag_name: 'v0.1.1' }, { tag_name: 'v2.0.0-rc' },
    { tag_name: 'v2.0.0', draft: true }, { tag_name: 'v2.0.0', prerelease: true },
    { tag_name: '../other' },
  ])('ignores a non-upgrade %o', async (response) => {
    const { start, create, fetchRelease } = startupFixture();
    fetchRelease.mockResolvedValueOnce(Response.json(response));
    await start();
    expect(create).not.toHaveBeenCalled();
  });

  it('checks again despite the popup cache and opens Help only on a matching click', async () => {
    const { start, click, create, fetchRelease, tabs } = startupFixture();
    await start();
    await start();
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][1]).toMatchObject({
      silent: true, message: expect.stringMatching(/نسخه.*0\.4\.0/),
    });
    fetchRelease.mockResolvedValueOnce(Response.json({ tag_name: 'v0.4.1' }));
    await start();
    expect(create).toHaveBeenCalledTimes(2);
    click('unrelated');
    expect(tabs).not.toHaveBeenCalled();
    click(create.mock.calls[0][0]);
    expect(tabs).toHaveBeenCalledWith({ url: 'chrome-extension://test/popup.html?page=settings#help' });
  });

  it('respects dismissal in the popup and permission revocation during a check', async () => {
    const { start, create, values, contains } = startupFixture();
    values[LAST_ALERT_KEY] = '0.4.0';
    await start();
    delete values[LAST_ALERT_KEY];
    contains.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await start();
    expect(create).not.toHaveBeenCalled();
  });

  it('retries after network and delivery failures without recording a false success', async () => {
    const { start, create, values, fetchRelease } = startupFixture();
    fetchRelease.mockRejectedValueOnce(new Error('offline'));
    create.mockImplementationOnce((_id, _options, done) => done(''));
    await start();
    await start();
    expect(values[LAST_ALERT_KEY]).toBeUndefined();
    await start();
    expect(values[LAST_ALERT_KEY]).toBe('0.4.0');
  });

  it('never sends a user to a substituted host, even through cached release data', async () => {
    const { values, fetchRelease } = startupFixture();
    const bad = 'https://other.invalid/file.zip';
    values.avadub_release_check_v1 = {
      currentVersion: '0.3.0', latestVersion: '0.4.0', checkedAt: Date.now(),
      downloadUrl: bad, updateAvailable: true,
    };
    fetchRelease.mockResolvedValueOnce(Response.json({
      tag_name: 'v0.4.0', html_url: bad,
      assets: [{ name: 'avadub-chrome-v0.4.0.zip', browser_download_url: bad }],
    }));
    const release = await checkLatestGitHubRelease('0.3.0');
    expect(release?.downloadUrl).toBe(GITHUB_RELEASE_TAG_BASE + '0.4.0');
    expect(fetchRelease).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
      credentials: 'omit', signal: expect.anything(),
    }));
  });
});
