import { findModelOption, getVoiceForLanguage, setCustomModels } from '../shared/models/find-model';
import { NLLB_MODEL_ID, OLD_MANA_VOICE } from '../shared/models/model-ids';
import {
  GEMINI_TEXT_MODEL_OPTIONS,
  GEMINI_TTS_MODEL_OPTIONS,
} from '../shared/models/online-models';
import { type AvaDubSettings, DEFAULT_SETTINGS, SETTINGS_STORAGE_KEY } from '../shared/settings';

const OLD_DEFAULT_MT_MODEL_ID = NLLB_MODEL_ID;

export let currentSettings: AvaDubSettings = { ...DEFAULT_SETTINGS };
let settingsLoaded = false;
let restricted: Promise<boolean> | undefined;

/** Share one browser check per worker. A transient failure can be retried on the next save. */
export function restrictLocalStorage(): Promise<boolean> {
  restricted ??= Promise.resolve()
    .then(() => chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }))
    .then(() => true)
    .catch(() => {
      restricted = undefined;
      return false;
    });
  return restricted;
}

/** Settings from an older version can name models that are gone. */
function migrateSettings(stored: Partial<AvaDubSettings>): Partial<AvaDubSettings> {
  const migrated = { ...stored };
  // Before Auto existed, everyone had chosen the models by hand or kept the default
  if (stored.autoMode === undefined) {
    const keptDefaults =
      stored.mtModelId === OLD_DEFAULT_MT_MODEL_ID &&
      stored.asrModelId === DEFAULT_SETTINGS.asrModelId;
    migrated.autoMode = keptDefaults;
    if (keptDefaults) migrated.mtModelId = DEFAULT_SETTINGS.mtModelId;
  }
  setCustomModels(migrated.customModels ?? []);
  // Better Persian voices took the place of the first Mana voice, which was the standard then.
  // Who picks it again since Auto exists wants it.
  if (stored.autoMode === undefined) {
    if (stored.ttsModelId === OLD_MANA_VOICE) migrated.ttsModelId = DEFAULT_SETTINGS.ttsModelId;
    if (stored.femaleVoiceId === OLD_MANA_VOICE && stored.maleVoiceId === 'fa_IR-ganji-medium') {
      migrated.femaleVoiceId = DEFAULT_SETTINGS.femaleVoiceId;
      migrated.maleVoiceId = DEFAULT_SETTINGS.maleVoiceId;
    }
  }
  // Models that are no longer offered give way to the standard ones
  for (const name of ['asrModelId', 'mtModelId', 'maleVoiceId', 'femaleVoiceId'] as const) {
    if (!findModelOption(migrated[name] ?? '')) delete migrated[name];
  }
  if (migrated.ttsModelId && !findModelOption(migrated.ttsModelId)) {
    migrated.ttsModelId = getVoiceForLanguage(
      migrated.ttsModelId,
      migrated.targetLang ?? DEFAULT_SETTINGS.targetLang
    );
  }
  for (const [name, options] of [
    ['geminiModelId', GEMINI_TEXT_MODEL_OPTIONS],
    ['geminiTtsModelId', GEMINI_TTS_MODEL_OPTIONS],
  ] as const) {
    if (!options.some(({ id }) => id === migrated[name])) delete migrated[name];
  }
  // Google opens the old standard model only to accounts that used it before
  if (!stored.geminiApiKey?.trim() && stored.geminiModelId === 'gemini-2.5-flash-lite') {
    delete migrated.geminiModelId;
  }
  return migrated;
}

export async function loadSettings(): Promise<AvaDubSettings> {
  if (settingsLoaded) return currentSettings;
  const stored = await chrome.storage.local.get(SETTINGS_STORAGE_KEY);
  const raw = stored[SETTINGS_STORAGE_KEY] as Partial<AvaDubSettings> | undefined;
  currentSettings = { ...DEFAULT_SETTINGS, ...(raw && migrateSettings(raw)) };
  // Disable obsolete legacy DOM CC scraper (replaced by 45s Look-Ahead Transcript Engine)
  currentSettings.useYoutubeCaptions = false;
  settingsLoaded = true;
  return currentSettings;
}

export async function saveSettings(patch: Partial<AvaDubSettings>): Promise<AvaDubSettings> {
  if (!(await restrictLocalStorage())) throw new Error('Cannot restrict access to local settings.');
  if (!settingsLoaded) await loadSettings();
  currentSettings = { ...currentSettings, ...patch };
  // Disable obsolete legacy DOM CC scraper (replaced by 45s Look-Ahead Transcript Engine)
  currentSettings.useYoutubeCaptions = false;
  await chrome.storage.local.set({ [SETTINGS_STORAGE_KEY]: currentSettings });
  return currentSettings;
}
