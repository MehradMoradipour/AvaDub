import {
  AZURE_SPEECH_REGIONS,
  AZURE_TTS_VOICES,
  ELEVENLABS_VOICES,
  GEMINI_TTS_VOICES,
  OPENAI_TTS_VOICES,
} from '../shared/cloud-catalog';
import { formatBytes } from '../shared/format';
import { parseCustomGlossary } from '../shared/glossary';
import { getDirection, getTranslations } from '../shared/i18n';
import { buildGitHubIssueUrl, formatLogsAsReport } from '../shared/logger';
import { isRtlLanguage } from '../shared/persian';
import { exportSubtitlesToSrt } from '../shared/subtitles-export';
import {
  ASR_MODEL_OPTIONS,
  findModelOption,
  GEMINI_TEXT_MODEL_OPTIONS,
  getPresetModelsForTier,
  MT_MODEL_OPTIONS,
  SOURCE_LANGUAGE_LIST,
  TARGET_LANGUAGE_LIST,
  TIER_LIST,
  TTS_MODEL_OPTIONS,
} from '../shared/tiers';
import {
  DEFAULT_SETTINGS,
  isPersianLanguage,
  type AsrProvider,
  type AvaDubSettings,
  type ExtensionStateSnapshot,
  type HardwareTierId,
  type LanguageCode,
  type LiveStep,
  type MtProvider,
  type OutputMode,
  type PipelineStage,
  type RuntimeMessage,
  type TargetLanguageCode,
  type TtsProvider,
  type UiFontFamily,
  type UiFontSize,
  type UiLanguage,
} from '../shared/types';
import {
  acknowledgeCurrentVersion,
  checkJustUpdated,
  checkLatestGitHubRelease,
  triggerExtensionUpdate,
  type JustUpdatedInfo,
  type ReleaseUpdateInfo,
} from '../shared/update-checker';
import { getAppVersion } from '../shared/version';

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing popup element #${id}`);
  return el as T;
}

type PopupTab = 'live' | 'models' | 'logs';

const isFullSettingsPage =
  new URLSearchParams(window.location.search).get('page') === 'settings';

let settings: AvaDubSettings = { ...DEFAULT_SETTINGS };
let state: ExtensionStateSnapshot | null = null;
let activeTab: PopupTab = isFullSettingsPage ? 'models' : 'live';
let onboardingDismissed = false;
let updateDismissed = false;
let updateInstallGuideVisible = false;
let latestReleaseInfo: ReleaseUpdateInfo | null = null;
let justUpdatedInfo: JustUpdatedInfo | null = null;

const UI_FONT_STACKS: Record<UiFontFamily, string> = {
  system:
    "'Vazirmatn', -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', Tahoma, sans-serif",
  vazirmatn: "'Vazirmatn', 'Vazir', Tahoma, system-ui, sans-serif",
  tahoma: "Tahoma, 'Segoe UI', Arial, sans-serif",
  inter: "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  mono: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
};

function applyTypographySettings(): void {
  const family: UiFontFamily = settings.uiFontFamily || 'system';
  const size: UiFontSize = settings.uiFontSize || 'normal';
  document.documentElement.style.setProperty(
    '--ui-font',
    UI_FONT_STACKS[family] || UI_FONT_STACKS.system
  );
  document.documentElement.classList.toggle('ui-size-compact', size === 'compact');
  document.documentElement.classList.toggle('ui-size-large', size === 'large');
}

function renderHardwareAndApiMonitor(): void {
  const t = getTranslations(settings.uiLanguage);
  const hw = state?.hardware;
  const tel = state?.telemetry;
  const usage = state?.apiUsage;

  byId('lbl-mon-hw').textContent = t.monitorHwLabel;
  byId('lbl-mon-speed').textContent = t.monitorSpeedLabel;
  byId('lbl-mon-api').textContent = t.monitorApiLabel;

  // Tile 1: Hardware + Live RAM
  const compute = hw ? (hw.hasWebGPU ? 'WebGPU' : 'CPU') : '...';
  const cores = hw?.hardwareConcurrency ? `${hw.hardwareConcurrency}c` : '';
  byId('val-mon-hw').textContent = cores ? `${compute} · ${cores}` : compute;
  const memMB = tel?.memoryUsedMB;
  const memLabel = memMB ? `${memMB} MB RAM` : t.memoryStateLabels[tel?.modelsMemoryState ?? 'unloaded'];
  byId('sub-mon-hw').textContent = memLabel;

  // Tile 2: Real-Time Stage Latency
  const totalStageMs = (tel?.lastAsrMs ?? 0) + (tel?.lastMtMs ?? 0) + (tel?.lastTtsMs ?? 0);
  if (totalStageMs > 0) {
    byId('val-mon-speed').textContent = formatMs(totalStageMs);
    const parts = [
      tel?.lastAsrMs ? `A:${formatMs(tel.lastAsrMs)}` : '',
      tel?.lastMtMs ? `T:${formatMs(tel.lastMtMs)}` : '',
      tel?.lastTtsMs ? `V:${formatMs(tel.lastTtsMs)}` : '',
    ].filter(Boolean);
    byId('sub-mon-speed').textContent = parts.join(' ');
  } else {
    byId('val-mon-speed').textContent = state?.isRunning ? 'Live' : '—';
    byId('sub-mon-speed').textContent = t.monitorIdle;
  }

  // Tile 3: Live API Usage
  const allLocal =
    settings.asrProvider === 'local' &&
    settings.mtProvider === 'local' &&
    (settings.outputMode === 'subtitles' || settings.ttsProvider === 'local');
  const reqSess = usage?.requestsSession ?? 0;
  const reqMin = usage?.requestsLastMin ?? 0;
  if (allLocal && reqSess === 0) {
    byId('val-mon-api').textContent = '0 req';
    byId('sub-mon-api').textContent = t.monitorLocalMode;
  } else {
    byId('val-mon-api').textContent = `${reqSess} · ${reqMin}/m`;
    const activeProv = usage?.model || (
      settings.mtProvider !== 'local'
        ? settings.mtProvider
        : settings.ttsProvider !== 'local'
          ? settings.ttsProvider
          : settings.asrProvider
    );
    byId('sub-mon-api').textContent = usage?.dailyLimitHit ? 'Cap hit' : activeProv;
  }
}

function renderUpdateBanner(): void {
  const t = getTranslations(settings.uiLanguage);
  byId('footer-version').textContent = `v${getAppVersion()}`;
  const checkBtn = byId<HTMLButtonElement>('btn-check-updates');
  if (!checkBtn.disabled) {
    checkBtn.textContent = latestReleaseInfo?.updateAvailable
      ? `${t.updateNowPrefix} v${latestReleaseInfo.latestVersion} ↗`
      : t.checkUpdatesBtn;
  }

  // Post-update confirmation banner ("Updated successfully to vX.Y.Z ✓")
  const justBanner = byId('just-updated-banner');
  if (justUpdatedInfo) {
    byId('lbl-just-updated-text').textContent =
      `${t.justUpdatedPrefix} v${justUpdatedInfo.currentVersion} ✓`;
    const notesLink = byId<HTMLAnchorElement>('link-release-notes');
    notesLink.textContent = t.releaseNotesLink;
    notesLink.href = justUpdatedInfo.releaseNotesUrl;
    justBanner.classList.remove('hidden');
  } else {
    justBanner.classList.add('hidden');
  }

  // New version available banner with explicit version number & 1-click update action
  const banner = byId('update-banner');
  if (!latestReleaseInfo?.updateAvailable || updateDismissed) {
    banner.classList.add('hidden');
    return;
  }
  byId('lbl-update-text').textContent =
    `${t.updateAvailablePrefix} v${latestReleaseInfo.latestVersion}`;
  byId('btn-update-now').textContent =
    `${t.updateNowPrefix} v${latestReleaseInfo.latestVersion} ⬇`;
  byId('lbl-update-hint').textContent = t.updateInstallHint;
  byId('btn-open-extensions').textContent = t.openExtensionsBtn;
  byId('update-install-row').classList.toggle('hidden', !updateInstallGuideVisible);
  banner.classList.remove('hidden');
}

// Render diff guards prevent tearing down untouched DOM trees on state updates
let lastTranscriptSig = '';
let lastLogsSig = '';
let lastPresetsSig = '';
let fallbackPollTimer: number | null = null;

function showError(message: string | null): void {
  const wrap = byId('error-wrap');
  const banner = byId<HTMLParagraphElement>('error-banner');
  if (!message) {
    banner.textContent = '';
    wrap.classList.add('hidden');
  } else {
    banner.textContent = message;
    wrap.classList.remove('hidden');
  }
}

function showNote(id: string, text: string): void {
  const note = byId(id);
  note.textContent = text;
  note.classList.remove('hidden');
  window.setTimeout(() => note.classList.add('hidden'), 3200);
}

function switchTab(tab: PopupTab): void {
  activeTab = tab;
  for (const name of ['live', 'models', 'logs'] as const) {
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
  const needTts = settings.outputMode !== 'subtitles' && settings.ttsProvider === 'local';
  const needAsr = settings.asrProvider === 'local';
  const needMt = settings.mtProvider === 'local';
  const selectedIds = [
    ...(needAsr ? [settings.asrModelId] : []),
    ...(needMt ? [settings.mtModelId] : []),
    ...(needTts ? [settings.ttsModelId] : []),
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

function formatMs(ms: number): string {
  if (!ms || ms <= 0) return '';
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
}

function buildDiagnosticReportText(): string {
  return formatLogsAsReport({
    version: getAppVersion(),
    browserUA: navigator.userAgent,
    webgpu: Boolean(state?.hardware?.hasWebGPU),
    tier: settings.tier,
    asrModel: settings.asrModelId,
    mtModel: settings.mtModelId,
    ttsModel: settings.ttsModelId,
    logs: state?.logs ?? [],
  });
}

function hasKeyForProvider(provider: string): boolean {
  if (provider === 'azure') return Boolean(settings.azureSpeechKey?.trim());
  if (provider === 'gemini') return Boolean(settings.geminiApiKey?.trim());
  if (provider === 'openai') return Boolean(settings.openaiApiKey?.trim());
  if (provider === 'elevenlabs') return Boolean(settings.elevenlabsApiKey?.trim());
  return true;
}

function getMissingCloudKeyCount(): number {
  const providers = new Set<string>([
    settings.asrProvider,
    settings.mtProvider,
    ...(settings.outputMode !== 'subtitles' ? [settings.ttsProvider] : []),
  ]);
  let missing = 0;
  for (const p of providers) {
    if (p !== 'local' && !hasKeyForProvider(p)) missing += 1;
  }
  return missing;
}

function getActiveSetupLabel(): string {
  const t = getTranslations(settings.uiLanguage);
  if (
    settings.asrProvider === 'local' &&
    settings.mtProvider === 'gemini' &&
    settings.ttsProvider === 'local'
  ) {
    return t.presetHybridFree;
  }
  if (
    settings.asrProvider === 'gemini' &&
    settings.mtProvider === 'gemini' &&
    settings.ttsProvider === 'gemini'
  ) {
    return t.presetGeminiFree;
  }
  if (settings.ttsProvider === 'elevenlabs') {
    return t.presetProStudio;
  }
  if (
    settings.asrProvider === 'local' &&
    settings.mtProvider === 'local' &&
    settings.ttsProvider === 'local'
  ) {
    return t.tierShort[settings.tier];
  }
  return 'Hybrid';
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
      const sizeStr = opt.approxMB > 0 ? ` · ${opt.approxMB} MB` : '';
      el.textContent = `${isFa ? opt.nameFa : opt.nameEn}${sizeStr}`;
      sel.appendChild(el);
    }
    sel.value = selectedValue;
  };

  const fillStatic = (id: string, label: string) => {
    const sel = byId<HTMLSelectElement>(id);
    sel.innerHTML = '';
    const el = document.createElement('option');
    el.value = label;
    el.textContent = label;
    sel.appendChild(el);
    sel.value = label;
  };

  const fillGeminiModels = (id: string) => {
    const sel = byId<HTMLSelectElement>(id);
    sel.innerHTML = '';
    for (const opt of GEMINI_TEXT_MODEL_OPTIONS) {
      const el = document.createElement('option');
      el.value = opt.id;
      el.textContent = isFa ? opt.nameFa : opt.nameEn;
      sel.appendChild(el);
    }
    sel.value = settings.geminiModelId || 'gemini-2.5-flash-lite';
  };

  if (settings.asrProvider === 'gemini') {
    fillGeminiModels('select-asr-model');
  } else if (settings.asrProvider === 'openai') {
    fillStatic('select-asr-model', 'OpenAI Whisper-1');
  } else {
    fill('select-asr-model', ASR_MODEL_OPTIONS, settings.asrModelId);
  }

  if (settings.mtProvider === 'gemini') {
    fillGeminiModels('select-mt-model');
  } else if (settings.mtProvider === 'openai') {
    fillStatic('select-mt-model', 'OpenAI GPT-4o Mini');
  } else {
    fill('select-mt-model', MT_MODEL_OPTIONS, settings.mtModelId);
  }

  // Dynamically show either Local Piper voices OR the selected Cloud API's voices
  const ttsSel = byId<HTMLSelectElement>('select-tts-model');
  if (settings.ttsProvider === 'azure') {
    ttsSel.innerHTML = '';
    for (const v of AZURE_TTS_VOICES) {
      const el = document.createElement('option');
      el.value = v.id;
      el.textContent = isFa ? v.labelFa : v.labelEn;
      ttsSel.appendChild(el);
    }
    ttsSel.value = settings.azureVoiceName || 'fa-IR-DilaraNeural';
  } else if (settings.ttsProvider === 'gemini') {
    ttsSel.innerHTML = '';
    for (const v of GEMINI_TTS_VOICES) {
      const el = document.createElement('option');
      el.value = v.id;
      el.textContent = isFa ? v.labelFa : v.labelEn;
      ttsSel.appendChild(el);
    }
    ttsSel.value = settings.geminiVoiceName || 'Aoede';
  } else if (settings.ttsProvider === 'openai') {
    ttsSel.innerHTML = '';
    for (const v of OPENAI_TTS_VOICES) {
      const el = document.createElement('option');
      el.value = v.id;
      el.textContent = isFa ? v.labelFa : v.labelEn;
      ttsSel.appendChild(el);
    }
    ttsSel.value = settings.openaiVoiceName || 'nova';
  } else if (settings.ttsProvider === 'elevenlabs') {
    ttsSel.innerHTML = '';
    for (const v of ELEVENLABS_VOICES) {
      const el = document.createElement('option');
      el.value = v.id;
      el.textContent = isFa ? v.labelFa : v.labelEn;
      ttsSel.appendChild(el);
    }
    ttsSel.value = settings.elevenlabsVoiceId || '21m00Tcm4TlvDq8ikWAM';
  } else {
    fill('select-tts-model', TTS_MODEL_OPTIONS, settings.ttsModelId);
  }
}

function renderWaveform(level: number, step: LiveStep): void {
  const wave = byId('waveform');
  const bars = wave.querySelectorAll<HTMLSpanElement>('.wbar');
  const isLive = step === 'hearing' || step === 'speaking';
  const isBusy =
    step === 'downloading' ||
    step === 'loading-cache' ||
    step === 'transcribing' ||
    step === 'translating';

  wave.classList.toggle('live', isLive);
  wave.classList.toggle('busy', isBusy);

  const weights = [0.5, 0.85, 1.0, 0.8, 0.5];
  const baseLevel = isBusy ? 0.35 : isLive ? Math.max(0.15, level) : 0.1;
  bars.forEach((bar, i) => {
    const jitter = isLive || isBusy ? 0.8 + ((Date.now() / 140 + i) % 4) * 0.1 : 1;
    const w = weights[i % weights.length];
    const px = Math.round(4 + Math.min(1, baseLevel * w * jitter) * 16);
    bar.style.height = `${px}px`;
  });
}

function renderStepper(): void {
  const t = getTranslations(settings.uiLanguage);
  const tel = state?.telemetry;
  const step: LiveStep = tel?.step ?? 'idle';
  const voiceOff = settings.outputMode === 'subtitles';

  const order: Record<string, number> = {
    idle: 0,
    downloading: 0,
    'loading-cache': 0,
    error: 0,
    hearing: 1,
    transcribing: 2,
    translating: 3,
    speaking: 4,
  };
  const currentIdx = order[step] ?? 0;

  const setNode = (id: string, idx: number, msText: string, skipped = false) => {
    const el = byId(id);
    el.classList.remove('active', 'done', 'skipped');
    if (skipped) {
      el.classList.add('skipped');
    } else if (currentIdx === idx) {
      el.classList.add('active');
    } else if (currentIdx > idx) {
      el.classList.add('done');
    }
    const msEl = el.querySelector('.step-ms');
    if (msEl) msEl.textContent = skipped ? t.stepSkipped : msText;
  };

  setNode('step-hear', 1, state?.isRunning ? 'Live' : '');
  setNode('step-text', 2, formatMs(tel?.lastAsrMs ?? 0));
  setNode('step-translate', 3, formatMs(tel?.lastMtMs ?? 0));
  setNode('step-voice', 4, formatMs(tel?.lastTtsMs ?? 0), voiceOff);

  const heardEl = byId('live-heard');
  const trEl = byId('live-translated');
  if (tel?.heardText) {
    heardEl.dir = isRtlLanguage(settings.sourceLang) ? 'rtl' : 'ltr';
    heardEl.textContent = `${t.heardLabel}: ${tel.heardText}`;
  } else {
    heardEl.dir = getDirection(settings.uiLanguage);
    heardEl.textContent = t.waitingSpeech;
  }

  if (tel?.translatedText) {
    trEl.dir = isRtlLanguage(settings.targetLang) ? 'rtl' : 'ltr';
    trEl.textContent = tel.translatedText;
  } else {
    trEl.textContent = '';
  }
}

function renderStageRow(stage: PipelineStage, modelId: string): void {
  const t = getTranslations(settings.uiLanguage);
  const badge = byId(`badge-${stage}`);
  const delBtn = byId<HTMLButtonElement>(`btn-del-${stage}`);
  const progWrap = byId(`prog-wrap-${stage}`);
  const bar = byId(`bar-${stage}`);
  const pctEl = byId(`pct-${stage}`);
  const sel = byId<HTMLSelectElement>(`select-${stage}-model`);

  const provider =
    stage === 'asr'
      ? settings.asrProvider
      : stage === 'mt'
        ? settings.mtProvider
        : settings.ttsProvider;

  const provSel = byId<HTMLSelectElement>(`select-${stage}-provider`);
  provSel.value = provider;
  // Keep dropdown enabled for Local, Gemini (lets user switch Flash-Lite / Flash / Pro!), and Cloud TTS voices
  sel.disabled = stage !== 'tts' && provider !== 'local' && provider !== 'gemini';

  if (provider !== 'local') {
    const keyPresent = hasKeyForProvider(provider);
    badge.className = keyPresent ? 'pill-badge cached' : 'pill-badge needs-dl';
    badge.textContent = keyPresent ? t.apiBadgeActive : t.apiBadgeKeyNeeded;
    progWrap.classList.add('hidden');
    delBtn.classList.add('hidden');
    return;
  }

  const live = state?.models[stage];
  const isLiveForThis = live && live.modelId === modelId;
  const cacheInfo = isModelCached(modelId);
  const opt = findModelOption(modelId);

  delBtn.textContent = t.deleteModelBtn;

  if (isLiveForThis && (live.status === 'downloading' || live.status === 'loading')) {
    badge.className = 'pill-badge downloading';
    const label = live.status === 'loading' ? t.modelLoadingCache : t.modelDownloading;
    badge.textContent = `${label} ${live.progress}%`;
    progWrap.classList.remove('hidden');
    bar.style.width = `${live.progress}%`;
    pctEl.textContent =
      live.status === 'downloading' && live.loadedBytes && live.totalBytes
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
  const recommended = state?.hardware?.recommendedTier ?? 'balanced';
  const sig = `${settings.uiLanguage}|${settings.tier}|${recommended}`;
  if (sig === lastPresetsSig) return;
  lastPresetsSig = sig;

  const container = byId<HTMLDivElement>('tier-list');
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

function renderLogs(): void {
  const t = getTranslations(settings.uiLanguage);
  const logs = state?.logs ?? [];
  const lastLog = logs[logs.length - 1];
  const sig = `${settings.uiLanguage}|${logs.length}|${lastLog?.ts ?? 0}|${lastLog?.message ?? ''}`;
  if (sig === lastLogsSig) return;
  lastLogsSig = sig;

  const box = byId('logs-list');
  box.innerHTML = '';

  if (logs.length === 0) {
    const p = document.createElement('div');
    p.className = 'log-line';
    p.textContent = t.logsEmpty;
    box.appendChild(p);
    return;
  }

  const frag = document.createDocumentFragment();
  for (let i = logs.length - 1, count = 0; i >= 0 && count < 60; i--, count++) {
    const entry = logs[i];
    const line = document.createElement('div');
    line.className = `log-line ${entry.level}`;
    const time = new Date(entry.ts).toISOString().slice(11, 19);
    const meta = entry.data
      ? ' ' +
        Object.entries(entry.data)
          .filter(([, v]) => v !== undefined)
          .map(([k, v]) => `${k}=${v}`)
          .join(' ')
      : '';
    line.textContent = `[${time}] [${entry.scope}] ${entry.message}${meta}`;
    frag.appendChild(line);
  }
  box.appendChild(frag);
}

function renderI18n(): void {
  const t = getTranslations(settings.uiLanguage);
  document.documentElement.lang = settings.uiLanguage;
  document.documentElement.dir = getDirection(settings.uiLanguage);

  byId('app-title').textContent = t.appName;
  byId('tab-live').textContent = t.tabLive;
  byId('tab-models').textContent = t.tabModels;
  byId('tab-logs').textContent = t.tabLogs;
  byId('btn-open-settings').title = t.openSettingsTab;
  byId('btn-open-settings').setAttribute('aria-label', t.openSettingsTab);
  byId('lbl-settings-subtitle').textContent = t.settingsPageSubtitle;

  for (const mode of ['subtitles', 'dub-and-subtitles', 'dub-only'] as const) {
    const btn = byId(`mode-${mode}`);
    btn.textContent = t.modeLabels[mode];
    btn.classList.toggle('active', settings.outputMode === mode);
  }

  const srtBtn = byId('src-mode-srt');
  const liveBtn = byId('src-mode-live');
  srtBtn.textContent = t.sourceModeSrt;
  liveBtn.textContent = t.sourceModeLiveAudio;
  srtBtn.classList.toggle('active', settings.translationSourceMode !== 'live-audio');
  liveBtn.classList.toggle('active', settings.translationSourceMode === 'live-audio');

  const asrProv = byId<HTMLSelectElement>('select-asr-provider');
  asrProv.options[0].textContent = t.providerLocal;
  asrProv.options[1].textContent = t.providerGemini;
  asrProv.options[2].textContent = t.providerOpenAi;

  const mtProv = byId<HTMLSelectElement>('select-mt-provider');
  mtProv.options[0].textContent = t.providerLocal;
  mtProv.options[1].textContent = t.providerGemini;
  mtProv.options[2].textContent = t.providerOpenAi;

  const ttsProv = byId<HTMLSelectElement>('select-tts-provider');
  ttsProv.options[0].textContent = t.providerLocal;
  ttsProv.options[1].textContent = t.providerAzure;
  ttsProv.options[2].textContent = t.providerGemini;
  ttsProv.options[3].textContent = t.providerElevenLabs;
  ttsProv.options[4].textContent = t.providerOpenAi;

  byId('lbl-api-presets-title').textContent = t.apiPresetsTitle;
  byId('lbl-p-hybrid').textContent = t.presetHybridFree;
  byId('sub-p-hybrid').textContent = t.presetHybridFreeSub;
  byId('tag-p-hybrid').textContent = t.presetHybridFreeTag;
  byId('lbl-p-local').textContent = t.presetAllLocal;
  byId('sub-p-local').textContent = t.presetAllLocalSub;
  byId('tag-p-local').textContent = t.presetAllLocalTag;
  byId('lbl-p-gemini').textContent = t.presetGeminiFree;
  byId('sub-p-gemini').textContent = t.presetGeminiFreeSub;
  byId('tag-p-gemini').textContent = t.presetGeminiFreeTag;
  byId('lbl-p-pro').textContent = t.presetProStudio;
  byId('sub-p-pro').textContent = t.presetProStudioSub;
  byId('tag-p-pro').textContent = t.presetProStudioTag;
  byId('lbl-api-usage-title').textContent = t.apiUsageTitle;

  const isHybridFree =
    settings.asrProvider === 'local' &&
    settings.mtProvider === 'gemini' &&
    settings.ttsProvider === 'local';
  const isGeminiStudio =
    settings.asrProvider === 'gemini' &&
    settings.mtProvider === 'gemini' &&
    settings.ttsProvider === 'gemini';
  const isProStudio = settings.ttsProvider === 'elevenlabs';
  const isAllLocal =
    settings.asrProvider === 'local' &&
    settings.mtProvider === 'local' &&
    settings.ttsProvider === 'local';

  byId('preset-hybrid-free').classList.toggle('active', isHybridFree);
  byId('preset-gemini-studio').classList.toggle('active', isGeminiStudio);
  byId('preset-pro-studio').classList.toggle('active', isProStudio);
  byId('preset-all-local').classList.toggle('active', isAllLocal);

  const syncInputVal = (id: string, val: string, placeholder: string) => {
    const el = byId<HTMLInputElement>(id);
    el.placeholder = placeholder;
    if (document.activeElement !== el) el.value = val;
  };
  byId('lbl-gemini-title').textContent = t.geminiCardTitle;
  syncInputVal('input-gemini-key', settings.geminiApiKey || '', t.geminiKeyPlaceholder);
  byId('link-gemini-key').textContent = t.geminiGetKeyLink;
  byId('lbl-more-keys').textContent = t.moreKeysTitle;
  syncInputVal('input-azure-key', settings.azureSpeechKey || '', t.azureKeyPlaceholder);
  byId('link-azure-key').textContent = t.azureGetKeyLink;
  const regionSel = byId<HTMLSelectElement>('select-azure-region');
  if (regionSel.options.length === 0) {
    for (const r of AZURE_SPEECH_REGIONS) {
      const opt = document.createElement('option');
      opt.value = r;
      opt.textContent = r;
      regionSel.appendChild(opt);
    }
  }
  regionSel.value = settings.azureSpeechRegion || 'eastus';
  syncInputVal('input-openai-key', settings.openaiApiKey || '', t.openaiKeyPlaceholder);
  syncInputVal('input-elevenlabs-key', settings.elevenlabsApiKey || '', t.elevenlabsKeyPlaceholder);
  syncInputVal(
    'input-elevenlabs-custom-voice',
    settings.elevenlabsCustomVoiceId || '',
    t.elevenlabsCustomVoicePlaceholder
  );

  byId('lbl-step-hear').textContent = t.stepHear;
  byId('lbl-step-text').textContent = t.stepText;
  byId('lbl-step-translate').textContent = t.stepTranslate;
  byId('lbl-step-voice').textContent = t.stepVoice;

  byId('btn-swap-lang').title = t.swapLanguages;
  byId('btn-swap-lang').setAttribute('aria-label', t.swapLanguages);

  const srcSelect = byId<HTMLSelectElement>('select-source-lang');
  srcSelect.innerHTML = '';
  for (const code of SOURCE_LANGUAGE_LIST) {
    const opt = document.createElement('option');
    opt.value = code;
    opt.textContent = t.langNames[code];
    srcSelect.appendChild(opt);
  }
  srcSelect.value = settings.sourceLang;

  const tgtSelect = byId<HTMLSelectElement>('select-target-lang');
  tgtSelect.innerHTML = '';
  for (const code of TARGET_LANGUAGE_LIST) {
    const opt = document.createElement('option');
    opt.value = code;
    opt.textContent = t.langNames[code];
    tgtSelect.appendChild(opt);
  }
  tgtSelect.value = settings.targetLang;

  byId('lbl-mixer-title').textContent = t.mixerTitle;
  byId('lbl-auto-pause').textContent = t.autoPauseVideo;
  byId('lbl-smart-sync').textContent = t.smartSyncPause;
  byId('lbl-show-source').textContent = t.showSourceSubtitle;
  byId('lbl-auto-gender').textContent = t.autoGenderVoice;
  byId('lbl-yt-cc').textContent = t.useYoutubeCaptions;
  byId('lbl-orig-vol').textContent = t.originalVolume;
  byId('lbl-dub-vol').textContent = t.dubVolume;
  byId('lbl-dub-rate').textContent = t.dubRate;
  byId('lbl-preview-title').textContent = t.livePreviewTitle;
  byId('btn-export-srt').textContent = t.exportSrtBtn;
  byId('btn-test-tts').textContent = t.testVoiceBtn;

  byId('lbl-preset-title').textContent = t.presetLabel;
  byId('lbl-models-hint').textContent = t.modelsHint;
  byId('lbl-stage-asr').textContent = t.stageAsr;
  byId('lbl-stage-mt').textContent = t.stageMt;
  byId('lbl-stage-tts').textContent = t.stageTts;
  byId('lbl-storage-title').textContent = t.storageTitle;
  byId('lbl-storage-path').textContent = t.storageLocationPath;
  byId('btn-clear-cache').textContent = t.clearCache;

  byId('lbl-logs-title').textContent = t.logsTitle;
  byId('lbl-appearance-title').textContent = t.appearanceTitle;
  byId('lbl-ui-font-family').textContent = t.uiFontFamilyLabel;
  byId('lbl-ui-font-size').textContent = t.uiFontSizeLabel;
  byId('lbl-voice-profiles').textContent = t.voiceProfilesLabel;
  byId('lbl-female-voice').textContent = t.femaleVoiceLabel;
  byId('lbl-male-voice').textContent = t.maleVoiceLabel;
  byId('lbl-glossary-title').textContent = t.glossaryTitle;
  byId('lbl-glossary-hint').textContent = t.glossaryHint;

  const fontSel = byId<HTMLSelectElement>('select-ui-font');
  fontSel.innerHTML = '';
  for (const key of ['system', 'vazirmatn', 'tahoma', 'inter', 'mono'] as const) {
    const opt = document.createElement('option');
    opt.value = key;
    opt.textContent = t.uiFontOptions[key];
    fontSel.appendChild(opt);
  }
  fontSel.value = settings.uiFontFamily || 'system';

  for (const sz of ['compact', 'normal', 'large'] as const) {
    const btn = byId(`font-size-${sz}`);
    btn.textContent = t.uiFontSizeOptions[sz];
    btn.classList.toggle('active', (settings.uiFontSize || 'normal') === sz);
  }

  const persianPiperVoices = TTS_MODEL_OPTIONS.filter(
    (v) => v.lang === 'fa' && v.store === 'opfs'
  );
  const fillVoiceProfile = (id: string, selectedVal: string) => {
    const sel = byId<HTMLSelectElement>(id);
    sel.innerHTML = '';
    for (const v of persianPiperVoices) {
      const opt = document.createElement('option');
      opt.value = v.id;
      opt.textContent = settings.uiLanguage === 'fa' ? v.nameFa : v.nameEn;
      sel.appendChild(opt);
    }
    sel.value = selectedVal;
  };
  fillVoiceProfile('select-female-voice', settings.femaleVoiceId || 'fa_IR-mana-medium');
  fillVoiceProfile('select-male-voice', settings.maleVoiceId || 'fa_IR-ganji-medium');

  const glossaryEl = byId<HTMLTextAreaElement>('input-custom-glossary');
  glossaryEl.placeholder = t.glossaryPlaceholder;
  if (document.activeElement !== glossaryEl) {
    glossaryEl.value = settings.customGlossaryText || '';
  }
  const glossaryCount = parseCustomGlossary(settings.customGlossaryText || '').length;
  const gBadge = byId('badge-glossary-count');
  if (glossaryCount > 0) {
    gBadge.textContent = `${glossaryCount} ${t.glossaryCountSuffix}`;
    gBadge.className = 'pill-badge cached';
  } else {
    gBadge.className = 'pill-badge subtle hidden';
  }
  applyTypographySettings();
  byId('btn-copy-logs').textContent = t.copyLogs;
  byId('btn-report-github').textContent = t.reportGitHub;
  byId('btn-error-report').textContent = t.reportGitHub;
  byId('btn-clear-logs').textContent = t.clearLogs;
  byId('lbl-onb-title').textContent = t.onboardingTitle;
  byId('lbl-onb-body').textContent = t.onboardingBody;
  byId('btn-onb-download').textContent = t.onboardingCta;
  const demoBtn = byId<HTMLButtonElement>('btn-run-demo');
  if (!demoBtn.disabled) demoBtn.textContent = t.demoBtn;
  byId('footer-privacy').textContent = t.footerPrivacy;
  renderUpdateBanner();

  byId('btn-ui-fa').classList.toggle('active', settings.uiLanguage === 'fa');
  byId('btn-ui-en').classList.toggle('active', settings.uiLanguage === 'en');

  populateModelSelects();
  renderPresets();
  renderControls();
  renderState();
}

function renderControls(): void {
  byId<HTMLInputElement>('chk-auto-pause').checked = settings.autoPauseVideo;
  byId<HTMLInputElement>('chk-smart-sync').checked = settings.smartSyncPause;
  byId<HTMLInputElement>('chk-source-sub').checked = settings.showSourceSubtitle;
  byId<HTMLInputElement>('chk-auto-gender').checked = Boolean(settings.autoGenderVoice);
  byId<HTMLInputElement>('chk-yt-cc').checked = settings.useYoutubeCaptions;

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
  const tel = state?.telemetry;
  const step: LiveStep = tel?.step ?? 'idle';
  const memState = tel?.modelsMemoryState ?? 'unloaded';
  const { missingCount, missingMB } = getMissingModelStats();

  byId('status-headline').textContent = t.stepHeadlines[step];
  const detailEl = byId('status-detail');
  if (state?.statusDetail) {
    detailEl.textContent = state.statusDetail;
    detailEl.classList.remove('hidden');
  } else {
    detailEl.textContent = '';
    detailEl.classList.add('hidden');
  }

  renderWaveform(state?.audioLevel ?? 0, step);
  renderStepper();
  renderHardwareAndApiMonitor();

  const hwPill = byId('hardware-pill');
  hwPill.textContent = state?.hardware
    ? state.hardware.hasWebGPU
      ? t.webgpuShort
      : t.cpuShort
    : '...';

  const memPill = byId('memory-pill');
  if (settings.autoGenderVoice && tel?.detectedGender && tel.detectedGender !== 'unknown') {
    memPill.textContent =
      tel.detectedGender === 'male' ? t.genderMale : t.genderFemale;
    memPill.className = 'chip warm';
  } else {
    memPill.textContent = t.memoryStateLabels[memState];
    memPill.className = `chip ${memState === 'warm-ram' ? 'warm' : 'subtle'}`;
  }

  // Live API Usage & Rate-Limit Meter
  const usage = state?.apiUsage;
  const usageValEl = byId('val-api-usage');
  const usageStatusEl = byId('val-api-quota-status');
  const reqSess = usage?.requestsSession ?? 0;
  const reqMin = usage?.requestsLastMin ?? 0;
  usageValEl.textContent = `${reqSess} req · ${reqMin}/min`;
  const cooldownLeft =
    usage && usage.cooldownUntilMs > Date.now()
      ? Math.ceil((usage.cooldownUntilMs - Date.now()) / 1000)
      : 0;
  if (usage?.dailyLimitHit) {
    usageStatusEl.className = 'usage-status danger';
    usageStatusEl.textContent = usage.rateLimitMessage || t.apiUsageDailyLimit;
  } else if (cooldownLeft > 0) {
    usageStatusEl.className = 'usage-status warn';
    usageStatusEl.textContent = `${t.apiUsageCooldown} (${cooldownLeft}s) — ${usage?.rateLimitMessage || ''}`;
  } else if (reqSess > 0) {
    usageStatusEl.className = 'usage-status';
    const activeModel = usage?.model || settings.geminiModelId;
    usageStatusEl.textContent = `${activeModel} · OK`;
  } else {
    usageStatusEl.className = 'usage-status';
    usageStatusEl.textContent = t.apiUsageLimitNote;
  }

  const missingCloudKeys = getMissingCloudKeyCount();
  const setupLabel = getActiveSetupLabel();
  const summaryDot = byId('summary-dot');
  summaryDot.classList.toggle('ready', missingCount === 0 && missingCloudKeys === 0);
  if (missingCloudKeys > 0) {
    byId('summary-text').textContent = `${setupLabel} · ${t.apiBadgeKeyNeeded}`;
  } else if (missingCount === 0) {
    byId('summary-text').textContent = `${setupLabel} · ${t.modelsSummaryReady}`;
  } else {
    byId('summary-text').textContent = `${setupLabel} · ${t.modelsSummaryMissing} (~${missingMB} MB)`;
  }
  byId('summary-link').textContent = t.manageModelsLink;

  // Smart BYOK API Keys badge & auto-expand when a selected cloud provider needs a key
  const apiBadge = byId('badge-api-keys');
  const hasAnyKey = Boolean(
    settings.geminiApiKey?.trim() ||
      settings.azureSpeechKey?.trim() ||
      settings.openaiApiKey?.trim() ||
      settings.elevenlabsApiKey?.trim()
  );
  if (missingCloudKeys > 0) {
    apiBadge.textContent = t.apiBadgeKeyNeeded;
    apiBadge.className = 'pill-badge needs-dl';
    byId<HTMLDetailsElement>('api-keys-details').open = true;
    const needsSecondaryKey =
      (settings.ttsProvider === 'azure' && !settings.azureSpeechKey?.trim()) ||
      (settings.ttsProvider === 'elevenlabs' && !settings.elevenlabsApiKey?.trim()) ||
      ((settings.asrProvider === 'openai' ||
        settings.mtProvider === 'openai' ||
        settings.ttsProvider === 'openai') &&
        !settings.openaiApiKey?.trim());
    if (needsSecondaryKey) {
      byId<HTMLDetailsElement>('more-keys-details').open = true;
    }
  } else if (hasAnyKey) {
    apiBadge.textContent = t.apiKeySavedBadge;
    apiBadge.className = 'pill-badge cached';
  } else {
    apiBadge.className = 'pill-badge subtle hidden';
  }

  const cta = byId<HTMLButtonElement>('btn-toggle-dub');
  if (running) {
    cta.textContent = t.stopDubbing;
    cta.classList.add('running');
  } else {
    cta.textContent =
      missingCount > 0 ? `${t.startWithDownload} (~${missingMB} MB)` : t.startDubbing;
    cta.classList.remove('running');
  }

  renderStageRow('asr', settings.asrModelId);
  renderStageRow('mt', settings.mtModelId);
  renderStageRow('tts', settings.ttsModelId);

  const allCloud =
    settings.asrProvider !== 'local' &&
    settings.mtProvider !== 'local' &&
    (settings.outputMode === 'subtitles' || settings.ttsProvider !== 'local');
  const hasStageError =
    state?.models.asr.status === 'error' ||
    state?.models.mt.status === 'error' ||
    state?.models.tts.status === 'error';
  const preloadBtn = byId<HTMLButtonElement>('btn-preload');
  const cancelBtn = byId<HTMLButtonElement>('btn-cancel-preload');
  cancelBtn.textContent = t.cancelDownloadBtn;
  cancelBtn.classList.toggle('hidden', !state?.isDownloading);

  if (state?.isDownloading) {
    preloadBtn.textContent = state.statusDetail || t.downloadingModelsBtn;
    preloadBtn.classList.remove('ready');
    preloadBtn.disabled = true;
  } else if (allCloud) {
    preloadBtn.textContent = t.noLocalDownloadNeeded;
    preloadBtn.classList.add('ready');
    preloadBtn.disabled = true;
  } else if (hasStageError) {
    preloadBtn.textContent =
      missingCount > 0 ? `${t.retryDownloadBtn} (~${missingMB} MB)` : t.retryDownloadBtn;
    preloadBtn.classList.remove('ready');
    preloadBtn.disabled = false;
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

  // Show slim first-time starter banner only when zero models are cached, no API keys set, and not downloading
  const showOnboarding =
    !onboardingDismissed &&
    Boolean(state?.storage) &&
    (state?.storage?.totalCachedBytes ?? 0) === 0 &&
    !hasAnyKey &&
    !state?.isDownloading &&
    !running;
  byId('onboarding-card').classList.toggle('hidden', !showOnboarding);

  if (state?.lastError) {
    showError(state.lastError);
  }

  const items = state?.recentSubtitles ?? [];
  const transcriptSig =
    items.length === 0
      ? `empty|${settings.uiLanguage}`
      : `${settings.uiLanguage}|${items.length}|${items[0].id}|${items[items.length - 1].id}`;
  if (transcriptSig !== lastTranscriptSig) {
    lastTranscriptSig = transcriptSig;
    const list = byId('transcript-list');
    list.innerHTML = '';
    if (items.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'feed-empty';
      empty.textContent = t.noTranscriptYet;
      list.appendChild(empty);
    } else {
      const frag = document.createDocumentFragment();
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
        src.textContent = `${item.sourceText} • ${formatMs(item.latencyMs)}`;
        card.appendChild(src);

        frag.appendChild(card);
      }
      list.appendChild(frag);
    }
  }

  if (activeTab === 'logs') {
    renderLogs();
  }
  syncAdaptiveFallbackPoller();
}

/**
 * Push updates arrive via chrome.runtime.onMessage (OFFSCREEN_STATE_EVENT).
 * Only run a gentle 1500 ms fallback poll while actively running/downloading (0 polling when idle!).
 */
function syncAdaptiveFallbackPoller(): void {
  const active = Boolean(state?.isRunning || state?.isDownloading);
  if (active && fallbackPollTimer === null) {
    fallbackPollTimer = window.setInterval(() => {
      void syncState();
    }, 1500);
  } else if (!active && fallbackPollTimer !== null) {
    window.clearInterval(fallbackPollTimer);
    fallbackPollTimer = null;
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

function openGitHubBugReport(): void {
  const report = buildDiagnosticReportText();
  void navigator.clipboard?.writeText(report).catch(() => {});
  const title = state?.lastError
    ? `[Bug]: ${state.lastError.slice(0, 72)}`
    : '[Bug]: Local audio translation issue';
  const url = buildGitHubIssueUrl(title, report);
  void chrome.tabs.create({ url });
}

function bindEvents(): void {
  byId('btn-ui-fa').addEventListener('click', () => {
    void updateSettings({ uiLanguage: 'fa' as UiLanguage });
  });
  byId('btn-ui-en').addEventListener('click', () => {
    void updateSettings({ uiLanguage: 'en' as UiLanguage });
  });

  byId('btn-open-settings').addEventListener('click', () => {
    if (typeof chrome !== 'undefined' && chrome.runtime?.openOptionsPage) {
      void chrome.runtime.openOptionsPage();
    } else if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
      void chrome.tabs.create({
        url: chrome.runtime.getURL('popup.html?page=settings'),
      });
    }
  });

  byId('tab-live').addEventListener('click', () => switchTab('live'));
  byId('tab-models').addEventListener('click', () => switchTab('models'));
  byId('tab-logs').addEventListener('click', () => {
    switchTab('logs');
    renderLogs();
  });
  byId('btn-models-summary').addEventListener('click', () => switchTab('models'));

  const bindMode = (mode: OutputMode) => {
    byId(`mode-${mode}`).addEventListener('click', () => {
      void updateSettings({
        outputMode: mode,
        enableDubbing: mode !== 'subtitles',
        enableSubtitles: mode !== 'dub-only',
      });
    });
  };
  bindMode('subtitles');
  bindMode('dub-and-subtitles');
  bindMode('dub-only');

  byId('src-mode-srt').addEventListener('click', () => {
    void updateSettings({ translationSourceMode: 'srt-lookahead' });
  });
  byId('src-mode-live').addEventListener('click', () => {
    void updateSettings({ translationSourceMode: 'live-audio' });
  });

  byId<HTMLSelectElement>('select-asr-provider').addEventListener('change', (e) => {
    void updateSettings({
      asrProvider: (e.target as HTMLSelectElement).value as AsrProvider,
    });
  });
  byId<HTMLSelectElement>('select-mt-provider').addEventListener('change', (e) => {
    void updateSettings({
      mtProvider: (e.target as HTMLSelectElement).value as MtProvider,
    });
  });
  byId<HTMLSelectElement>('select-tts-provider').addEventListener('change', (e) => {
    void updateSettings({
      ttsProvider: (e.target as HTMLSelectElement).value as TtsProvider,
    });
  });

  const bindApiKeyInput = (
    id: string,
    field:
      | 'geminiApiKey'
      | 'azureSpeechKey'
      | 'openaiApiKey'
      | 'elevenlabsApiKey'
      | 'elevenlabsCustomVoiceId'
  ) => {
    let timer: number | undefined;
    const el = byId<HTMLInputElement>(id);
    const saveNow = () => {
      window.clearTimeout(timer);
      void updateSettings({ [field]: el.value.trim() });
    };
    el.addEventListener('input', () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(saveNow, 250);
    });
    el.addEventListener('change', saveNow);
  };
  bindApiKeyInput('input-gemini-key', 'geminiApiKey');
  bindApiKeyInput('input-azure-key', 'azureSpeechKey');
  bindApiKeyInput('input-openai-key', 'openaiApiKey');
  bindApiKeyInput('input-elevenlabs-key', 'elevenlabsApiKey');
  bindApiKeyInput('input-elevenlabs-custom-voice', 'elevenlabsCustomVoiceId');
  byId<HTMLSelectElement>('select-azure-region').addEventListener('change', (e) => {
    void updateSettings({ azureSpeechRegion: (e.target as HTMLSelectElement).value });
  });

  byId<HTMLSelectElement>('select-ui-font').addEventListener('change', (e) => {
    void updateSettings({
      uiFontFamily: (e.target as HTMLSelectElement).value as UiFontFamily,
    });
  });
  const UI_TO_SUBTITLE_PX: Record<UiFontSize, number> = {
    compact: 17,
    normal: 20,
    large: 26,
  };
  for (const sz of ['compact', 'normal', 'large'] as const) {
    byId(`font-size-${sz}`).addEventListener('click', () => {
      void updateSettings({
        uiFontSize: sz,
        subtitleFontSize: UI_TO_SUBTITLE_PX[sz],
      });
    });
  }
  byId<HTMLSelectElement>('select-female-voice').addEventListener('change', (e) => {
    void updateSettings({ femaleVoiceId: (e.target as HTMLSelectElement).value });
  });
  byId<HTMLSelectElement>('select-male-voice').addEventListener('change', (e) => {
    void updateSettings({ maleVoiceId: (e.target as HTMLSelectElement).value });
  });
  {
    let glossaryTimer: number | undefined;
    const gEl = byId<HTMLTextAreaElement>('input-custom-glossary');
    const saveGlossary = () => {
      window.clearTimeout(glossaryTimer);
      void updateSettings({ customGlossaryText: gEl.value });
    };
    gEl.addEventListener('input', () => {
      window.clearTimeout(glossaryTimer);
      glossaryTimer = window.setTimeout(saveGlossary, 350);
    });
    gEl.addEventListener('change', saveGlossary);
  }

  // 1-Click Smart Presets (honest quotas, zero 2-key traps)
  byId('preset-hybrid-free').addEventListener('click', () => {
    void updateSettings({
      engineMode: 'byok',
      translationSourceMode: 'srt-lookahead',
      asrProvider: 'local',
      asrModelId: 'onnx-community/whisper-base',
      mtProvider: 'gemini',
      geminiModelId: 'gemini-2.5-flash-lite',
      ttsProvider: 'local',
      ttsModelId: isPersianLanguage(settings.targetLang)
        ? 'fa_IR-mana-medium'
        : 'en_US-hfc_female-medium',
    });
  });
  byId('preset-gemini-studio').addEventListener('click', () => {
    void updateSettings({
      engineMode: 'byok',
      translationSourceMode: 'srt-lookahead',
      asrProvider: 'gemini',
      mtProvider: 'gemini',
      geminiModelId: 'gemini-2.5-flash-lite',
      ttsProvider: 'gemini',
    });
  });
  byId('preset-pro-studio').addEventListener('click', () => {
    // Only uses Gemini MT if user already entered a Gemini key; otherwise stays 1-key with Local MT
    const useGeminiMt = Boolean(settings.geminiApiKey?.trim());
    const useOpenAiMt = !useGeminiMt && Boolean(settings.openaiApiKey?.trim());
    const localTier: HardwareTierId = state?.hardware?.hasWebGPU ? 'high-quality' : 'balanced';
    const localPreset = getPresetModelsForTier(localTier, settings.targetLang);
    void updateSettings({
      engineMode: 'byok',
      translationSourceMode: 'srt-lookahead',
      asrProvider: 'local',
      asrModelId: localPreset.asrModelId,
      mtProvider: useGeminiMt ? 'gemini' : useOpenAiMt ? 'openai' : 'local',
      mtModelId: localPreset.mtModelId,
      geminiModelId: 'gemini-2.5-flash-lite',
      ttsProvider: 'elevenlabs',
    });
  });
  byId('preset-all-local').addEventListener('click', () => {
    // Auto-select the genuinely best local tier for the user's actual hardware
    const bestTier: HardwareTierId = state?.hardware?.hasWebGPU ? 'high-quality' : 'balanced';
    const preset = getPresetModelsForTier(bestTier, settings.targetLang);
    void updateSettings({
      engineMode: 'local',
      tier: bestTier,
      asrProvider: 'local',
      mtProvider: 'local',
      ttsProvider: 'local',
      ...preset,
    });
  });

  byId<HTMLSelectElement>('select-source-lang').addEventListener('change', (e) => {
    void updateSettings({ sourceLang: (e.target as HTMLSelectElement).value as LanguageCode });
  });
  byId<HTMLSelectElement>('select-target-lang').addEventListener('change', (e) => {
    const val = (e.target as HTMLSelectElement).value as TargetLanguageCode;
    const preset = getPresetModelsForTier(settings.tier, val);
    void updateSettings({ targetLang: val, ttsModelId: preset.ttsModelId });
  });

  byId('btn-swap-lang').addEventListener('click', () => {
    const nextSource: LanguageCode = settings.targetLang;
    const srcAsTarget: TargetLanguageCode =
      settings.sourceLang === 'fa' ||
      settings.sourceLang === 'prs' ||
      settings.sourceLang === 'en'
        ? settings.sourceLang
        : 'en';
    const nextTarget: TargetLanguageCode =
      srcAsTarget === nextSource
        ? isPersianLanguage(nextSource)
          ? 'en'
          : 'fa'
        : srcAsTarget;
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

  byId('btn-onb-dismiss').addEventListener('click', () => {
    onboardingDismissed = true;
    byId('onboarding-card').classList.add('hidden');
  });

  byId('btn-update-dismiss').addEventListener('click', () => {
    updateDismissed = true;
    byId('update-banner').classList.add('hidden');
  });

  byId('btn-update-now').addEventListener('click', () => {
    if (!latestReleaseInfo) return;
    void triggerExtensionUpdate(latestReleaseInfo).then((mode) => {
      if (mode === 'zip-download') {
        updateInstallGuideVisible = true;
        renderUpdateBanner();
      }
    });
  });

  byId('btn-open-extensions').addEventListener('click', () => {
    if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
      void chrome.tabs.create({ url: 'chrome://extensions' });
    }
  });

  byId('btn-just-updated-dismiss').addEventListener('click', () => {
    justUpdatedInfo = null;
    byId('just-updated-banner').classList.add('hidden');
    void acknowledgeCurrentVersion(getAppVersion());
  });

  byId('btn-check-updates').addEventListener('click', () => {
    const btn = byId<HTMLButtonElement>('btn-check-updates');
    const note = byId('update-status-note');
    const t = getTranslations(settings.uiLanguage);
    btn.disabled = true;
    btn.textContent = t.checkingUpdatesBtn;
    note.classList.add('hidden');
    updateDismissed = false;
    void checkLatestGitHubRelease(getAppVersion(), true)
      .then((info) => {
        latestReleaseInfo = info;
        renderUpdateBanner();
        if (info?.updateAvailable) {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        } else if (info && !info.updateAvailable) {
          note.textContent = getTranslations(settings.uiLanguage).upToDateNote;
          note.classList.remove('hidden');
          window.setTimeout(() => note.classList.add('hidden'), 3200);
        }
      })
      .finally(() => {
        btn.disabled = false;
        renderUpdateBanner();
      });
  });

  byId('btn-onb-download').addEventListener('click', () => {
    const recTier: HardwareTierId = state?.hardware?.hasWebGPU ? 'high-quality' : 'balanced';
    const preset = getPresetModelsForTier(recTier, settings.targetLang);
    const nextSettings: AvaDubSettings = { ...settings, tier: recTier, ...preset };
    onboardingDismissed = true;
    switchTab('models');
    void updateSettings({ tier: recTier, ...preset }).then(() => {
      void chrome.runtime.sendMessage({
        type: 'AVADUB_PRELOAD_TIER',
        tier: recTier,
        settings: nextSettings,
      } satisfies RuntimeMessage);
    });
  });

  byId('btn-run-demo').addEventListener('click', () => {
    const btn = byId<HTMLButtonElement>('btn-run-demo');
    const t = getTranslations(settings.uiLanguage);
    btn.disabled = true;
    btn.textContent = t.demoRunningBtn;
    showError(null);
    void chrome.runtime
      .sendMessage({
        type: 'AVADUB_RUN_DEMO',
        settings,
      } satisfies RuntimeMessage)
      .then(async (res: { ok?: boolean; error?: string }) => {
        if (res && !res.ok) showError(res.error || 'Demo failed');
        await syncState();
      })
      .finally(() => {
        btn.disabled = false;
        btn.textContent = getTranslations(settings.uiLanguage).demoBtn;
      });
  });

  byId<HTMLInputElement>('chk-auto-pause').addEventListener('change', (e) => {
    void updateSettings({ autoPauseVideo: (e.target as HTMLInputElement).checked });
  });
  byId<HTMLInputElement>('chk-smart-sync').addEventListener('change', (e) => {
    void updateSettings({ smartSyncPause: (e.target as HTMLInputElement).checked });
  });
  byId<HTMLInputElement>('chk-source-sub').addEventListener('change', (e) => {
    void updateSettings({ showSourceSubtitle: (e.target as HTMLInputElement).checked });
  });
  byId<HTMLInputElement>('chk-auto-gender').addEventListener('change', (e) => {
    void updateSettings({ autoGenderVoice: (e.target as HTMLInputElement).checked });
  });
  byId<HTMLInputElement>('chk-yt-cc').addEventListener('change', (e) => {
    void updateSettings({ useYoutubeCaptions: (e.target as HTMLInputElement).checked });
  });

  let sliderSaveTimer: number | undefined;
  const debouncedSliderPatch = (patch: Partial<AvaDubSettings>) => {
    settings = { ...settings, ...patch };
    window.clearTimeout(sliderSaveTimer);
    sliderSaveTimer = window.setTimeout(() => {
      void chrome.runtime.sendMessage({
        type: 'AVADUB_UPDATE_SETTINGS',
        settings: patch,
      } satisfies RuntimeMessage);
    }, 80);
  };

  byId<HTMLInputElement>('range-orig-vol').addEventListener('input', (e) => {
    const v = Number((e.target as HTMLInputElement).value) / 100;
    byId('val-orig-vol').textContent = `${Math.round(v * 100)}%`;
    debouncedSliderPatch({ originalVolume: v });
  });
  byId<HTMLInputElement>('range-dub-vol').addEventListener('input', (e) => {
    const v = Number((e.target as HTMLInputElement).value) / 100;
    byId('val-dub-vol').textContent = `${Math.round(v * 100)}%`;
    debouncedSliderPatch({ dubVolume: v });
  });
  byId<HTMLInputElement>('range-dub-rate').addEventListener('input', (e) => {
    const v = Number((e.target as HTMLInputElement).value) / 100;
    byId('val-dub-rate').textContent = `${v.toFixed(2)}x`;
    debouncedSliderPatch({ dubRate: v });
  });

  byId<HTMLSelectElement>('select-asr-model').addEventListener('change', (e) => {
    const val = (e.target as HTMLSelectElement).value;
    if (settings.asrProvider === 'gemini') {
      void updateSettings({ geminiModelId: val });
    } else {
      void updateSettings({ asrModelId: val });
    }
  });
  byId<HTMLSelectElement>('select-mt-model').addEventListener('change', (e) => {
    const val = (e.target as HTMLSelectElement).value;
    if (settings.mtProvider === 'gemini') {
      void updateSettings({ geminiModelId: val });
    } else {
      void updateSettings({ mtModelId: val });
    }
  });
  byId<HTMLSelectElement>('select-tts-model').addEventListener('change', (e) => {
    const val = (e.target as HTMLSelectElement).value;
    if (settings.ttsProvider === 'azure') {
      void updateSettings({ azureVoiceName: val });
    } else if (settings.ttsProvider === 'gemini') {
      void updateSettings({ geminiVoiceName: val });
    } else if (settings.ttsProvider === 'openai') {
      void updateSettings({ openaiVoiceName: val });
    } else if (settings.ttsProvider === 'elevenlabs') {
      void updateSettings({ elevenlabsVoiceId: val });
      if (val === 'custom') {
        byId<HTMLDetailsElement>('api-keys-details').open = true;
        byId<HTMLDetailsElement>('more-keys-details').open = true;
      }
    } else {
      void updateSettings({ ttsModelId: val });
    }
  });

  const bindDelete = (stage: PipelineStage, getModelId: () => string) => {
    byId(`btn-del-${stage}`).addEventListener('click', () => {
      void chrome.runtime
        .sendMessage({
          type: 'AVADUB_DELETE_MODEL',
          modelId: getModelId(),
        } satisfies RuntimeMessage)
        .then(async () => {
          showNote('cache-note', getTranslations(settings.uiLanguage).modelDeleted);
          await syncState();
        });
    });
  };
  bindDelete('asr', () => settings.asrModelId);
  bindDelete('mt', () => settings.mtModelId);
  bindDelete('tts', () => settings.ttsModelId);

  byId('btn-test-tts').addEventListener('click', () => {
    const btn = byId<HTMLButtonElement>('btn-test-tts');
    const t = getTranslations(settings.uiLanguage);
    btn.disabled = true;
    btn.textContent = t.testingVoiceBtn;
    showError(null);
    void chrome.runtime
      .sendMessage({
        type: 'AVADUB_PREVIEW_VOICE',
        voiceId: settings.ttsModelId,
        targetLang: settings.targetLang,
        rate: settings.dubRate,
        volume: settings.dubVolume,
      } satisfies RuntimeMessage)
      .then(async (res: { ok?: boolean; error?: string }) => {
        if (res && !res.ok) showError(res.error || 'Voice preview failed');
        await syncState();
      })
      .finally(() => {
        btn.disabled = false;
        btn.textContent = getTranslations(settings.uiLanguage).testVoiceBtn;
      });
  });

  byId('btn-export-srt').addEventListener('click', () => {
    const t = getTranslations(settings.uiLanguage);
    void chrome.runtime
      .sendMessage({ type: 'AVADUB_EXPORT_SUBTITLES' } satisfies RuntimeMessage)
      .then((res: { ok?: boolean; subtitles?: ExtensionStateSnapshot['recentSubtitles'] }) => {
        const list =
          res?.subtitles && res.subtitles.length > 0
            ? res.subtitles
            : state?.recentSubtitles ?? [];
        if (list.length === 0) {
          showError(t.noSubtitlesToExport);
          return;
        }
        const srt = exportSubtitlesToSrt(list, settings.showSourceSubtitle);
        const blob = new Blob([srt], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `avadub-subtitles-${new Date().toISOString().slice(0, 10)}.srt`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      });
  });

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

  byId('btn-cancel-preload').addEventListener('click', () => {
    showError(null);
    void chrome.runtime
      .sendMessage({ type: 'AVADUB_CANCEL_DOWNLOAD' } satisfies RuntimeMessage)
      .then(async () => {
        showNote('cache-note', getTranslations(settings.uiLanguage).downloadCancelled);
        await syncState();
      });
  });

  byId('btn-clear-cache').addEventListener('click', () => {
    void chrome.runtime
      .sendMessage({ type: 'AVADUB_CLEAR_CACHE' } satisfies RuntimeMessage)
      .then(async () => {
        showNote('cache-note', getTranslations(settings.uiLanguage).cacheCleared);
        await syncState();
      });
  });

  byId('btn-copy-logs').addEventListener('click', () => {
    const report = buildDiagnosticReportText();
    void navigator.clipboard?.writeText(report).then(() => {
      showNote('logs-note', getTranslations(settings.uiLanguage).logsCopied);
    });
  });
  byId('btn-report-github').addEventListener('click', () => openGitHubBugReport());
  byId('btn-error-report').addEventListener('click', () => openGitHubBugReport());
  byId('btn-clear-logs').addEventListener('click', () => {
    void chrome.runtime
      .sendMessage({ type: 'AVADUB_CLEAR_LOGS' } satisfies RuntimeMessage)
      .then(() => syncState());
  });
}

function applyFullPageLayout(): void {
  if (!isFullSettingsPage) return;
  document.documentElement.classList.add('full-page');
  byId('settings-page-banner').classList.remove('hidden');
  // Open API keys, Appearance & Sync/Audio controls by default and balance both columns evenly
  const apiCard = byId<HTMLDetailsElement>('api-keys-details');
  apiCard.open = true;
  byId<HTMLDetailsElement>('appearance-details').open = true;
  const mixerCard = byId<HTMLDetailsElement>('mixer-card');
  mixerCard.open = true;
  apiCard.parentElement?.appendChild(mixerCard);
  switchTab('models');
}

async function init(): Promise<void> {
  applyFullPageLayout();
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

  // Show 1-time confirmation banner if user just upgraded to a newer version
  void checkJustUpdated(getAppVersion()).then((updated) => {
    if (updated) {
      justUpdatedInfo = updated;
      renderUpdateBanner();
    }
  });

  // Passive cached check (30m TTL) against GitHub Releases for newer extension versions
  void checkLatestGitHubRelease(getAppVersion()).then((info) => {
    if (info) {
      latestReleaseInfo = info;
      renderUpdateBanner();
    }
  });

  // Real-time push updates from Offscreen Document (zero polling when idle!)
  if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((message: RuntimeMessage) => {
      if (message.type === 'OFFSCREEN_STATE_EVENT' && state) {
        state = {
          ...state,
          ...message.state,
          models: message.state.models
            ? { ...state.models, ...message.state.models }
            : state.models,
        };
        renderPresets();
        renderState();
      } else if (message.type === 'OFFSCREEN_SUBTITLE_EVENT' && state) {
        state = {
          ...state,
          recentSubtitles: [message.subtitle, ...state.recentSubtitles].slice(0, 8),
        };
        renderState();
      }
    });
  }

  window.addEventListener('unload', () => {
    if (fallbackPollTimer !== null) {
      window.clearInterval(fallbackPollTimer);
      fallbackPollTimer = null;
    }
  });
}

void init();
