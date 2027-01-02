import { parseCustomGlossary } from '../../shared/glossary';
import { getTranslations } from '../../shared/i18n';
import { SOURCE_LANGUAGE_LIST, TARGET_LANGUAGE_LIST } from '../../shared/languages';
import type { RuntimeMessage } from '../../shared/messages';
import { AZURE_SPEECH_REGIONS } from '../../shared/models/cloud-catalog';
import { findModelOption } from '../../shared/models/find-model';
import { TTS_MODEL_OPTIONS } from '../../shared/models/voice-models';
import type { StageProvider } from '../../shared/settings';
import { GITHUB_RELEASE_TAG_BASE, UPDATE_ALERTS_KEY, updateAlertsEnabled } from '../../shared/update-checker';
import { getAppVersion } from '../../shared/version';
import {
  bindBanners,
  getRelease,
  installUpdate,
  loadBanners,
  loadRelease,
  renderBanners,
} from '../common/banners';
import { bindLive, renderSoundLevel } from '../common/live';
import {
  closeProblem,
  copyReport,
  getLabel,
  getProblem,
  onClick,
  reportProblem,
  run,
  showNote,
  text,
} from '../common/page';
import { connect, send, store, swapLanguages, sync } from '../common/store';
import {
  bindSettings,
  byId,
  fillSelect,
  hasKey,
  isKeyMissing,
  PANE_STORAGE_KEY,
  type SelectOption,
  showSettings,
  translatePage,
} from '../common/ui';
import { bindActivity, renderActivity, renderLog, renderUsage } from './activity';
import { bindAutoCard, renderAutoCard } from './auto-card';
import { bindDeveloper, renderDeveloper } from './developer';
import { bindDownloads, renderDownload, renderInstalled } from './downloads';
import { bindStages, getLocalModels, getModelChoice, renderStages } from './model-choice';
import { bindOwnModels, renderOwnModels } from './own-models';
import { showPane } from './panes';
import { bindPresets, renderPresets } from './preset-list';

const BUTTON_NOTE_MS = 2500;

/** Texts that a button shows for a moment instead of its own, such as "Copied". */
const buttonNotes = new Map<string, string>();

/** Says next to each key whether it is saved and whether the current setup needs it. */
function renderKeys(): void {
  const { asrProvider, mtProvider, ttsProvider } = store.settings;
  const t = text();
  for (const status of document.querySelectorAll<HTMLElement>('[data-key-status]')) {
    const provider = status.dataset.keyStatus as StageProvider;
    const isNeeded = [asrProvider, mtProvider, ttsProvider].includes(provider as never);
    status.textContent = hasKey(provider) ? t.keySaved : isNeeded ? t.keyNeeded : t.keyUnused;
    status.classList.toggle('warning', isNeeded && !hasKey(provider));
  }
}

function render(): void {
  const { settings } = store;
  const translations = getTranslations(settings.uiLanguage);
  const { banners, langNames, quick, settings: t } = translations;
  const toOptions = (labels: Record<string, string>, ids = Object.keys(labels)): SelectOption[] =>
    ids.map((value) => ({ value, label: labels[value] }));
  const version = getAppVersion();
  const release = getRelease();

  translatePage(translations, settings.uiLanguage);
  showPane();

  fillSelect(byId('font'), toOptions(t.fonts), settings.uiFontFamily);
  fillSelect(byId('source-lang'), toOptions(langNames, SOURCE_LANGUAGE_LIST), settings.sourceLang);
  fillSelect(byId('target-lang'), toOptions(langNames, TARGET_LANGUAGE_LIST), settings.targetLang);
  fillSelect(byId('output'), toOptions(quick.modes), settings.outputMode);
  fillSelect(
    byId('azure-region'),
    AZURE_SPEECH_REGIONS.map((value) => ({ value, label: value })),
    settings.azureSpeechRegion
  );
  const speakerVoices = TTS_MODEL_OPTIONS.filter(
    ({ lang, store: place }) => lang === 'fa' && place === 'opfs'
  ).map((voice) => ({ value: voice.id, label: getLabel(voice) }));
  fillSelect(byId('female-voice'), speakerVoices, settings.femaleVoiceId);
  fillSelect(byId('male-voice'), speakerVoices, settings.maleVoiceId);
  for (const row of document.querySelectorAll<HTMLElement>('.speaker-voice')) {
    row.hidden = !settings.autoGenderVoice;
  }

  renderStages();
  showSettings(settings);

  const voice = getModelChoice('tts');
  const voiceId = voice.field ? String(settings[voice.field]) : '';
  const localVoice = settings.ttsProvider === 'local' ? findModelOption(voiceId) : undefined;
  byId('voice-name').textContent = localVoice
    ? getLabel(localVoice)
    : (voice.options.find(({ value }) => value === voiceId)?.label ?? voiceId);
  byId('voice-provider').textContent = t.providers[settings.ttsProvider];

  renderBanners(translations);
  renderPresets();
  renderAutoCard();
  renderDownload();
  renderOwnModels();
  renderInstalled();
  renderActivity();
  renderDeveloper(getLocalModels('mt'));
  renderKeys();
  renderUsage();
  renderLog();

  byId<HTMLTextAreaElement>('word-list').placeholder = t.wordsPlaceholder;
  for (const input of document.querySelectorAll<HTMLInputElement>('input[type="password"]')) {
    input.placeholder = t.keyPlaceholder;
    input.autocomplete = 'off';
  }
  byId('words-count').textContent = t.wordsCount.replace(
    '{count}',
    parseCustomGlossary(settings.customGlossaryText).length.toLocaleString(settings.uiLanguage)
  );
  byId('keys-badge').hidden = !isKeyMissing();

  const problem = getProblem();
  byId('problem').hidden = !problem;
  byId('problem-detail').textContent = problem;

  byId('version').textContent = t.version.replace('{version}', version);
  byId('help-badge').hidden = !release?.updateAvailable;
  byId('check-updates').textContent = release?.updateAvailable
    ? `${banners.updateNow} ${release.latestVersion}`
    : t.checkUpdates;
  byId('check-updates').classList.toggle('primary', Boolean(release?.updateAvailable));
  byId<HTMLAnchorElement>('whats-new').href = `${GITHUB_RELEASE_TAG_BASE}${
    release?.updateAvailable ? release.latestVersion : version
  }`;
  byId('play-sample').textContent = t.playSample;
  byId('play-example').textContent = t.example;
  for (const [id, note] of buttonNotes) byId(id).textContent = note;
}

function noteOnButton(id: string, note: string): void {
  buttonNotes.set(id, note);
  render();
  window.setTimeout(() => {
    buttonNotes.delete(id);
    render();
  }, BUTTON_NOTE_MS);
}

/** Runs a sound request. Its button is off and says so until the sound is ready. */
async function play(id: string, message: RuntimeMessage): Promise<void> {
  const button = byId<HTMLButtonElement>(id);
  button.disabled = true;
  buttonNotes.set(id, text().playing);
  await run(message);
  button.disabled = false;
  buttonNotes.delete(id);
  render();
}

function bindUpdateAlerts(): void {
  const toggle = byId<HTMLInputElement>('notify-updates');
  const refresh = async () => {
    toggle.checked = await updateAlertsEnabled().catch(() => false);
    toggle.disabled = false;
  };
  void refresh();
  toggle.addEventListener('change', async () => {
    toggle.disabled = true;
    try {
      const enable = toggle.checked;
      if (enable && !(await chrome.permissions.request({ permissions: ['notifications'] }))) {
        showNote(text().alertsUnavailable);
        return;
      }
      await chrome.storage.local.set({ [UPDATE_ALERTS_KEY]: enable });
      if (!enable && chrome.runtime.getManifest().optional_permissions?.includes('notifications')) {
        await chrome.permissions.remove({ permissions: ['notifications'] });
      }
    } catch {
      showNote(text().alertsUnavailable);
    } finally {
      await refresh();
    }
  });
}

async function checkUpdates(): Promise<void> {
  if (getRelease()?.updateAvailable) {
    await installUpdate();
    return;
  }
  buttonNotes.set('check-updates', text().checking);
  render();
  const release = await loadRelease(true);
  buttonNotes.delete('check-updates');
  if (release?.updateAvailable) render();
  else noteOnButton('check-updates', release ? text().upToDate : text().updateFailed);
}

function bindEvents(): void {
  bindSettings();
  window.addEventListener('hashchange', showPane);
  // The popup asks for a pane while this page may already be open
  window.addEventListener('storage', ({ key, newValue }) => {
    if (key === PANE_STORAGE_KEY && newValue) location.hash = newValue;
  });
  window.addEventListener('focus', () => void sync());

  onClick('swap', swapLanguages);
  onClick('play-sample', () => {
    const { ttsModelId, targetLang, dubRate, dubVolume } = store.settings;
    return play('play-sample', {
      type: 'AVADUB_PREVIEW_VOICE',
      voiceId: ttsModelId,
      targetLang,
      rate: dubRate,
      volume: dubVolume,
    });
  });
  onClick('play-example', () =>
    play('play-example', { type: 'AVADUB_RUN_DEMO', settings: store.settings })
  );
  onClick('check-updates', checkUpdates);
  bindUpdateAlerts();
  onClick('open-extensions', () => chrome.tabs.create({ url: 'chrome://extensions' }));
  for (const button of document.querySelectorAll('.report')) {
    button.addEventListener('click', reportProblem);
  }
  onClick('problem-close', closeProblem);
  onClick('copy-log', () => copyReport().then(() => noteOnButton('copy-log', text().copied)));
}

async function init(): Promise<void> {
  bindEvents();
  bindBanners();
  bindStages();
  bindPresets();
  bindDownloads();
  bindActivity();
  bindLive();
  bindAutoCard();
  bindOwnModels();
  await bindDeveloper(() => getLocalModels('mt'));
  await connect(render, renderSoundLevel);

  await send({
    type: store.state?.hardware ? 'AVADUB_INSPECT_STORAGE' : 'AVADUB_DETECT_HARDWARE',
  });
  await sync();

  await loadBanners();
}

void init();
