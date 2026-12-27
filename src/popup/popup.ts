import { formatBytes } from '../engines/model-cache';
import { getDirection, getTranslations } from '../shared/i18n';
import { isRtlLanguage } from '../shared/persian';
import {
  ASR_MODEL_OPTIONS,
  findModelOption,
  getPresetModelsForTier,
  MT_MODEL_OPTIONS,
  TIER_LIST,
  TTS_MODEL_OPTIONS,
} from '../shared/tiers';
import type {
  AvaDubSettings,
  ExtensionStateSnapshot,
  HardwareTierId,
  LanguageCode,
  PipelineStage,
  RuntimeMessage,
  UiLanguage,
} from '../shared/types';
import { DEFAULT_SETTINGS } from '../shared/types';

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing popup element #${id}`);
  return el as T;
}

type PopupTab = 'live' | 'models' | 'api';

let settings: AvaDubSettings = { ...DEFAULT_SETTINGS };
let state: ExtensionStateSnapshot | null = null;
let activeTab: PopupTab = 'live';

function showError(message: string | null): void {
  const banner = byId<HTMLParagraphElement>('error-banner');
  if (!message) {
    banner.textContent = '';
    banner.classList.add('hidden');
  } else {
    banner.textContent = message;
    banner.classList.remove('hidden');
  }
}

function showTransientNote(text: string): void {
  const note = byId('cache-note');
  note.textContent = text;
  note.classList.remove('hidden');
  window.setTimeout(() => note.classList.add('hidden'), 3500);
}

function switchTab(tab: PopupTab): void {
  activeTab = tab;
  for (const name of ['live', 'models', 'api'] as const) {
    const isCurrent = name === activeTab;
    byId(`tab-${name}`).classList.toggle('active', isCurrent);
    byId(`tab-${name}`).setAttribute('aria-selected', String(isCurrent));
    byId(`panel-${name}`).classList.toggle('hidden', !isCurrent);
  }
}

function isModelCached(modelId: string): { cached: boolean; bytes: number; builtIn: boolean } {
  const opt = findModelOption(modelId);
  if (!opt || opt.store === 'built-in') {
    return { cached: true, bytes: 0, builtIn: true };
  }
  const info = state?.storage?.models[modelId];
  return {
    cached: Boolean(info?.cached),
    bytes: info?.bytes ?? 0,
    builtIn: false,
  };
}

function getMissingModelStats(): { missingCount: number; missingMB: number } {
  const selectedIds = [
    settings.asrModelId,
    settings.mtModelId,
    ...(settings.enableDubbing ? [settings.ttsModelId] : []),
  ];
  let missingCount = 0;
  let missingMB = 0;
  for (const id of selectedIds) {
    const info = isModelCached(id);
    if (!info.cached && !info.builtIn) {
      missingCount += 1;
      missingMB += findModelOption(id)?.approxMB ?? 0;
    }
  }
  return { missingCount, missingMB };
}

function populateModelSelects(): void {
  const isFa = settings.uiLanguage === 'fa';
  const fill = (
    id: string,
    options: typeof ASR_MODEL_OPTIONS,
    selectedValue: string
  ) => {
    const sel = byId<HTMLSelectElement>(id);
    sel.innerHTML = '';
    for (const opt of options) {
      const el = document.createElement('option');
      el.value = opt.id;
      const sizeStr = opt.approxMB > 0 ? ` (~${opt.approxMB} MB)` : '';
      el.textContent = `${isFa ? opt.nameFa : opt.nameEn}${sizeStr}`;
      sel.appendChild(el);
    }
    sel.value = selectedValue;
  };

  fill('select-asr-model', ASR_MODEL_OPTIONS, settings.asrModelId);
  fill('select-mt-model', MT_MODEL_OPTIONS, settings.mtModelId);
  fill('select-tts-model', TTS_MODEL_OPTIONS, settings.ttsModelId);
}

function renderStageRow(stage: PipelineStage, modelId: string): void {
  const t = getTranslations(settings.uiLanguage);
  const badge = byId(`badge-${stage}`);
  const delBtn = byId<HTMLButtonElement>(`btn-del-${stage}`);
  const progWrap = byId(`prog-wrap-${stage}`);
  const bar = byId(`bar-${stage}`);
  const pctEl = byId(`pct-${stage}`);

  const live = state?.models[stage];
  const isLiveForThis = live && live.modelId === modelId;
  const cacheInfo = isModelCached(modelId);
  const opt = findModelOption(modelId);

  delBtn.textContent = t.deleteModelBtn;

  if (isLiveForThis && live.status === 'downloading') {
    badge.className = 'pill-badge downloading';
    badge.textContent = `${t.modelDownloading} ${live.progress}%`;
    progWrap.classList.remove('hidden');
    bar.style.width = `${live.progress}%`;
    pctEl.textContent =
      live.loadedBytes && live.totalBytes
        ? `${live.progress}% (${formatBytes(live.loadedBytes)}/${formatBytes(live.totalBytes)})`
        : `${live.progress}%`;
    delBtn.classList.add('hidden');
    return;
  }

  if (isLiveForThis && live.status === 'error') {
    badge.className = 'pill-badge error';
    badge.textContent = t.modelError;
    progWrap.classList.add('hidden');
    delBtn.classList.toggle('hidden', !cacheInfo.cached || cacheInfo.builtIn);
    return;
  }

  progWrap.classList.add('hidden');

  if (cacheInfo.builtIn) {
    badge.className = 'pill-badge cached';
    badge.textContent = t.modelBuiltIn;
    delBtn.classList.add('hidden');
  } else if (cacheInfo.cached) {
    badge.className = 'pill-badge cached';
    const loadedNow = isLiveForThis && live.status === 'ready';
    badge.textContent = `${loadedNow ? t.modelReadyLive : t.modelCached} (${formatBytes(cacheInfo.bytes)})`;
    delBtn.classList.remove('hidden');
  } else {
    badge.className = 'pill-badge needs-dl';
    const est = opt?.approxMB ? ` ~${opt.approxMB} MB` : '';
    badge.textContent = `${t.modelNeedsDownload}${est}`;
    delBtn.classList.add('hidden');
  }
}

function renderPresets(): void {
  const t = getTranslations(settings.uiLanguage);
  const container = byId<HTMLDivElement>('tier-list');
  const recommended = state?.hardware?.recommendedTier ?? 'balanced';
  container.innerHTML = '';

  byId('lbl-preset-desc').textContent = t.tiers[settings.tier].subtitle;

  for (const spec of TIER_LIST) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `preset-btn ${settings.tier === spec.id ? 'selected' : ''}`;
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', String(settings.tier === spec.id));
    const star = spec.id === recommended ? ' ★' : '';
    btn.textContent = `${t.tierShort[spec.id]}${star}`;
    btn.addEventListener('click', () => {
      const preset = getPresetModelsForTier(
        spec.id as HardwareTierId,
        settings.targetLang
      );
      void updateSettings({
        tier: spec.id as HardwareTierId,
        ...preset,
      });
    });
    container.appendChild(btn);
  }
}

function renderI18n(): void {
  const t = getTranslations(settings.uiLanguage);
  document.documentElement.lang = settings.uiLanguage;
  document.documentElement.dir = getDirection(settings.uiLanguage);

  byId('app-title').textContent = t.appName;
  byId('tab-live').textContent = t.tabLive;
  byId('tab-models').textContent = t.tabModels;
  byId('tab-api').textContent = t.tabApi;

  byId('lbl-source-lang').textContent = t.sourceLanguage;
  byId('lbl-target-lang').textContent = t.targetLanguage;
  byId('btn-swap-lang').title = t.swapLanguages;
  byId('btn-swap-lang').setAttribute('aria-label', t.swapLanguages);

  const srcSelect = byId<HTMLSelectElement>('select-source-lang');
  srcSelect.options[0].textContent = t.langEn;
  srcSelect.options[1].textContent = t.langFa;
  srcSelect.options[2].textContent = t.langAuto;
  srcSelect.value = settings.sourceLang;

  const tgtSelect = byId<HTMLSelectElement>('select-target-lang');
  tgtSelect.options[0].textContent = t.langFa;
  tgtSelect.options[1].textContent = t.langEn;
  tgtSelect.value = settings.targetLang;

  byId('pill-dub').textContent = t.pillDub;
  byId('pill-subtitles').textContent = t.pillSubtitles;
  byId('pill-yt-cc').textContent = t.pillYtCc;

  byId('lbl-mixer-title').textContent = t.mixerTitle;
  byId('lbl-show-source').textContent = t.showSourceSubtitle;
  byId('lbl-orig-vol').textContent = t.originalVolume;
  byId('lbl-dub-vol').textContent = t.dubVolume;
  byId('lbl-dub-rate').textContent = t.dubRate;
  byId('lbl-preview-title').textContent = t.livePreviewTitle;

  byId('lbl-preset-title').textContent = t.presetLabel;
  byId('lbl-models-hint').textContent = t.modelsHint;
  byId('lbl-stage-asr').textContent = t.stageAsr;
  byId('lbl-stage-mt').textContent = t.stageMt;
  byId('lbl-stage-tts').textContent = t.stageTts;
  byId('lbl-storage-title').textContent = t.storageTitle;
  byId('lbl-storage-path').textContent = t.storageLocationPath;
  byId('btn-clear-cache').textContent = t.clearCache;

  byId('lbl-api-title').textContent = t.apiComingSoonTitle;
  byId('lbl-api-body').textContent = t.apiComingSoonBody;
  byId('footer-privacy').textContent = t.footerPrivacy;

  const apiList = byId<HTMLUListElement>('api-list');
  apiList.innerHTML = '';
  for (const item of t.apiProvidersList) {
    const li = document.createElement('li');
    li.textContent = item;
    apiList.appendChild(li);
  }

  byId('btn-ui-fa').classList.toggle('active', settings.uiLanguage === 'fa');
  byId('btn-ui-en').classList.toggle('active', settings.uiLanguage === 'en');

  populateModelSelects();
  renderPresets();
  renderControls();
  renderState();
}

function renderControls(): void {
  const setPill = (id: string, on: boolean) => {
    const btn = byId(id);
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', String(on));
  };
  setPill('pill-dub', settings.enableDubbing);
  setPill('pill-subtitles', settings.enableSubtitles);
  setPill('pill-yt-cc', settings.useYoutubeCaptions);

  byId<HTMLInputElement>('chk-source-sub').checked = settings.showSourceSubtitle;

  const origPct = Math.round(settings.originalVolume * 100);
  byId<HTMLInputElement>('range-orig-vol').value = String(origPct);
  byId('val-orig-vol').textContent = `${origPct}%`;

  const dubPct = Math.round(settings.dubVolume * 100);
  byId<HTMLInputElement>('range-dub-vol').value = String(dubPct);
  byId('val-dub-vol').textContent = `${dubPct}%`;

  const rateVal = Math.round(settings.dubRate * 100);
  byId<HTMLInputElement>('range-dub-rate').value = String(rateVal);
  byId('val-dub-rate').textContent = `${settings.dubRate.toFixed(2)}x`;
}

function renderState(): void {
  const t = getTranslations(settings.uiLanguage);
  const running = Boolean(state?.isRunning);
  const status = state?.status ?? 'idle';
  const { missingCount, missingMB } = getMissingModelStats();

  byId('status-dot').className = `dot ${status}`;
  byId('status-text').textContent = t.statusLabels[status];

  const detailEl = byId('status-detail');
  if (state?.statusDetail) {
    detailEl.textContent = state.statusDetail;
    detailEl.classList.remove('hidden');
  } else {
    detailEl.textContent = '';
    detailEl.classList.add('hidden');
  }

  byId('audio-meter').style.width = `${Math.round((state?.audioLevel ?? 0) * 100)}%`;

  const hwPill = byId('hardware-pill');
  hwPill.textContent = state?.hardware
    ? state.hardware.hasWebGPU
      ? t.webgpuShort
      : t.cpuShort
    : '...';

  // Summary strip on Live tab
  const summaryDot = byId('summary-dot');
  summaryDot.classList.toggle('ready', missingCount === 0);
  byId('summary-text').textContent =
    missingCount === 0
      ? `${t.tierShort[settings.tier]} • ${t.modelsSummaryReady}`
      : `${t.tierShort[settings.tier]} • ${t.modelsSummaryMissing} (~${missingMB} MB)`;
  byId('summary-link').textContent = t.manageModelsLink;

  // Primary CTA button
  const cta = byId<HTMLButtonElement>('btn-toggle-dub');
  if (running) {
    cta.textContent = t.stopDubbing;
    cta.classList.add('running');
  } else {
    cta.textContent =
      missingCount > 0 ? `${t.startWithDownload} (~${missingMB} MB)` : t.startDubbing;
    cta.classList.remove('running');
  }

  // Models tab stages + download button + storage used
  renderStageRow('asr', settings.asrModelId);
  renderStageRow('mt', settings.mtModelId);
  renderStageRow('tts', settings.ttsModelId);

  const preloadBtn = byId<HTMLButtonElement>('btn-preload');
  if (state?.isDownloading) {
    preloadBtn.textContent = state.statusDetail || t.downloadingModelsBtn;
    preloadBtn.classList.remove('ready');
    preloadBtn.disabled = true;
  } else if (missingCount > 0) {
    preloadBtn.textContent = `${t.preloadModels} (~${missingMB} MB)`;
    preloadBtn.classList.remove('ready');
    preloadBtn.disabled = false;
  } else {
    preloadBtn.textContent = t.modelsReadyBtn;
    preloadBtn.classList.add('ready');
    preloadBtn.disabled = false;
  }

  byId('val-storage-used').textContent = formatBytes(
    state?.storage?.totalCachedBytes ?? 0
  );

  if (state?.lastError) {
    showError(state.lastError);
  }

  const list = byId('transcript-list');
  list.innerHTML = '';
  const items = state?.recentSubtitles ?? [];
  if (items.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'feed-empty';
    empty.textContent = t.noTranscriptYet;
    list.appendChild(empty);
  } else {
    for (const item of items) {
      const card = document.createElement('div');
      card.className = 'feed-item';

      const target = document.createElement('div');
      target.className = 'feed-target';
      target.dir = isRtlLanguage(item.targetLang) ? 'rtl' : 'ltr';
      target.textContent = item.translatedText;
      card.appendChild(target);

      const src = document.createElement('div');
      src.className = 'feed-source';
      src.dir = isRtlLanguage(item.sourceLang) ? 'rtl' : 'ltr';
      src.textContent = `${item.sourceText} • ${item.latencyMs}ms`;
      card.appendChild(src);

      list.appendChild(card);
    }
  }
}

async function updateSettings(patch: Partial<AvaDubSettings>): Promise<void> {
  settings = { ...settings, ...patch };
  renderI18n();
  await chrome.runtime.sendMessage({
    type: 'AVADUB_UPDATE_SETTINGS',
    settings: patch,
  } satisfies RuntimeMessage);
}

async function syncState(): Promise<void> {
  const res = (await chrome.runtime.sendMessage({
    type: 'AVADUB_GET_STATE',
  } satisfies RuntimeMessage)) as {
    ok?: boolean;
    state?: ExtensionStateSnapshot;
    settings?: AvaDubSettings;
  };
  if (res?.settings) settings = { ...DEFAULT_SETTINGS, ...res.settings };
  if (res?.state) state = res.state;
  renderState();
}

async function handleToggleDubbing(): Promise<void> {
  const t = getTranslations(settings.uiLanguage);
  showError(null);

  if (state?.isRunning) {
    await chrome.runtime.sendMessage({ type: 'AVADUB_STOP' } satisfies RuntimeMessage);
    await syncState();
    return;
  }

  const [activeTabInfo] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!activeTabInfo || typeof activeTabInfo.id !== 'number') {
    showError(t.errorNoActiveTab);
    return;
  }

  if (
    activeTabInfo.url &&
    (activeTabInfo.url.startsWith('chrome://') ||
      activeTabInfo.url.startsWith('chrome-extension://') ||
      activeTabInfo.url.startsWith('brave://') ||
      activeTabInfo.url.startsWith('edge://'))
  ) {
    showError(t.errorProtectedTab);
    return;
  }

  const res = (await chrome.runtime.sendMessage({
    type: 'AVADUB_START_TAB',
    tabId: activeTabInfo.id,
    settings,
  } satisfies RuntimeMessage)) as { ok?: boolean; error?: string };

  if (!res?.ok) {
    showError(res?.error || 'Failed to start dubbing');
  }
  await syncState();
}

function bindEvents(): void {
  byId('btn-ui-fa').addEventListener('click', () => {
    void updateSettings({ uiLanguage: 'fa' as UiLanguage });
  });
  byId('btn-ui-en').addEventListener('click', () => {
    void updateSettings({ uiLanguage: 'en' as UiLanguage });
  });

  byId('tab-live').addEventListener('click', () => switchTab('live'));
  byId('tab-models').addEventListener('click', () => switchTab('models'));
  byId('tab-api').addEventListener('click', () => switchTab('api'));
  byId('btn-models-summary').addEventListener('click', () => switchTab('models'));

  byId<HTMLSelectElement>('select-source-lang').addEventListener('change', (e) => {
    void updateSettings({ sourceLang: (e.target as HTMLSelectElement).value as LanguageCode });
  });
  byId<HTMLSelectElement>('select-target-lang').addEventListener('change', (e) => {
    const val = (e.target as HTMLSelectElement).value as Exclude<LanguageCode, 'auto'>;
    const preset = getPresetModelsForTier(settings.tier, val);
    void updateSettings({ targetLang: val, ttsModelId: preset.ttsModelId });
  });

  byId('btn-swap-lang').addEventListener('click', () => {
    const nextSource: LanguageCode = settings.targetLang;
    const rawTarget: Exclude<LanguageCode, 'auto'> =
      settings.sourceLang === 'fa' ? 'fa' : 'en';
    const nextTarget =
      rawTarget === nextSource ? (nextSource === 'fa' ? 'en' : 'fa') : rawTarget;
    const preset = getPresetModelsForTier(settings.tier, nextTarget);
    void updateSettings({
      sourceLang: nextSource,
      targetLang: nextTarget,
      ttsModelId: preset.ttsModelId,
    });
  });

  byId('btn-toggle-dub').addEventListener('click', () => {
    void handleToggleDubbing();
  });

  byId('pill-dub').addEventListener('click', () => {
    void updateSettings({ enableDubbing: !settings.enableDubbing });
  });
  byId('pill-subtitles').addEventListener('click', () => {
    void updateSettings({ enableSubtitles: !settings.enableSubtitles });
  });
  byId('pill-yt-cc').addEventListener('click', () => {
    void updateSettings({ useYoutubeCaptions: !settings.useYoutubeCaptions });
  });

  byId<HTMLInputElement>('chk-source-sub').addEventListener('change', (e) => {
    void updateSettings({ showSourceSubtitle: (e.target as HTMLInputElement).checked });
  });

  byId<HTMLInputElement>('range-orig-vol').addEventListener('input', (e) => {
    const v = Number((e.target as HTMLInputElement).value) / 100;
    byId('val-orig-vol').textContent = `${Math.round(v * 100)}%`;
    void updateSettings({ originalVolume: v });
  });
  byId<HTMLInputElement>('range-dub-vol').addEventListener('input', (e) => {
    const v = Number((e.target as HTMLInputElement).value) / 100;
    byId('val-dub-vol').textContent = `${Math.round(v * 100)}%`;
    void updateSettings({ dubVolume: v });
  });
  byId<HTMLInputElement>('range-dub-rate').addEventListener('input', (e) => {
    const v = Number((e.target as HTMLInputElement).value) / 100;
    byId('val-dub-rate').textContent = `${v.toFixed(2)}x`;
    void updateSettings({ dubRate: v });
  });

  byId<HTMLSelectElement>('select-asr-model').addEventListener('change', (e) => {
    void updateSettings({ asrModelId: (e.target as HTMLSelectElement).value });
  });
  byId<HTMLSelectElement>('select-mt-model').addEventListener('change', (e) => {
    void updateSettings({ mtModelId: (e.target as HTMLSelectElement).value });
  });
  byId<HTMLSelectElement>('select-tts-model').addEventListener('change', (e) => {
    void updateSettings({ ttsModelId: (e.target as HTMLSelectElement).value });
  });

  const bindDelete = (stage: PipelineStage, getModelId: () => string) => {
    byId(`btn-del-${stage}`).addEventListener('click', () => {
      void chrome.runtime
        .sendMessage({
          type: 'AVADUB_DELETE_MODEL',
          modelId: getModelId(),
        } satisfies RuntimeMessage)
        .then(async () => {
          showTransientNote(getTranslations(settings.uiLanguage).modelDeleted);
          await syncState();
        });
    });
  };
  bindDelete('asr', () => settings.asrModelId);
  bindDelete('mt', () => settings.mtModelId);
  bindDelete('tts', () => settings.ttsModelId);

  byId('btn-preload').addEventListener('click', () => {
    showError(null);
    void chrome.runtime
      .sendMessage({
        type: 'AVADUB_PRELOAD_TIER',
        tier: settings.tier,
        settings,
      } satisfies RuntimeMessage)
      .then(async (res) => {
        if (res && !res.ok) showError(res.error || 'Download failed');
        await syncState();
      });
  });

  byId('btn-clear-cache').addEventListener('click', () => {
    void chrome.runtime
      .sendMessage({ type: 'AVADUB_CLEAR_CACHE' } satisfies RuntimeMessage)
      .then(async () => {
        showTransientNote(getTranslations(settings.uiLanguage).cacheCleared);
        await syncState();
      });
  });
}

async function init(): Promise<void> {
  bindEvents();
  const res = (await chrome.runtime.sendMessage({
    type: 'AVADUB_GET_STATE',
  } satisfies RuntimeMessage)) as {
    ok?: boolean;
    state?: ExtensionStateSnapshot;
    settings?: AvaDubSettings;
  };
  if (res?.settings) settings = { ...DEFAULT_SETTINGS, ...res.settings };
  if (res?.state) state = res.state;
  renderI18n();

  if (!state?.hardware) {
    void chrome.runtime
      .sendMessage({ type: 'AVADUB_DETECT_HARDWARE' } satisfies RuntimeMessage)
      .then(() => syncState());
  } else {
    void chrome.runtime
      .sendMessage({ type: 'AVADUB_INSPECT_STORAGE' } satisfies RuntimeMessage)
      .then(() => syncState());
  }

  window.setInterval(() => {
    void syncState();
  }, 500);
}

void init();
