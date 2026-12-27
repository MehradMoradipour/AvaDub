import { getDirection, getTranslations } from '../shared/i18n';
import { isRtlLanguage } from '../shared/persian';
import { TIER_LIST } from '../shared/tiers';
import type {
  AvaDubSettings,
  ExtensionStateSnapshot,
  HardwareTierId,
  LanguageCode,
  RuntimeMessage,
  UiLanguage,
} from '../shared/types';
import { DEFAULT_SETTINGS } from '../shared/types';

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing popup element #${id}`);
  return el as T;
}

let settings: AvaDubSettings = { ...DEFAULT_SETTINGS };
let state: ExtensionStateSnapshot | null = null;
let activeTabPanel: 'local' | 'api' = 'local';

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

function renderI18n(): void {
  const t = getTranslations(settings.uiLanguage);
  const dir = getDirection(settings.uiLanguage);
  document.documentElement.lang = settings.uiLanguage;
  document.documentElement.dir = dir;

  byId('app-title').textContent = t.appName;
  byId('app-tagline').textContent = t.tagline;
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

  byId('tab-local').textContent = t.engineTabLocal;
  byId('tab-api').textContent = t.engineTabApi;
  byId('lbl-tier-title').textContent = t.tierTitle;
  byId('lbl-audio-title').textContent = t.audioControlsTitle;
  byId('lbl-enable-dubbing').textContent = t.enableDubbing;
  byId('lbl-enable-subtitles').textContent = t.enableSubtitles;
  byId('lbl-show-source').textContent = t.showSourceSubtitle;
  byId('lbl-orig-vol').textContent = t.originalVolume;
  byId('lbl-dub-vol').textContent = t.dubVolume;
  byId('lbl-dub-rate').textContent = t.dubRate;
  byId('lbl-models-title').textContent = t.modelsTitle;
  byId('lbl-stage-asr').textContent = t.stageAsr;
  byId('lbl-stage-mt').textContent = t.stageMt;
  byId('lbl-stage-tts').textContent = t.stageTts;
  byId('btn-preload').textContent = t.preloadModels;
  byId('btn-clear-cache').textContent = t.clearCache;
  byId('lbl-preview-title').textContent = t.livePreviewTitle;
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

  renderTiers();
  renderControls();
  renderState();
}

function renderTiers(): void {
  const t = getTranslations(settings.uiLanguage);
  const container = byId<HTMLDivElement>('tier-list');
  const recommended = state?.hardware?.recommendedTier ?? 'balanced';
  container.innerHTML = '';

  for (const spec of TIER_LIST) {
    const copy = t.tiers[spec.id];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `tier-item ${settings.tier === spec.id ? 'selected' : ''}`;
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', String(settings.tier === spec.id));

    const top = document.createElement('div');
    top.className = 'tier-top';

    const name = document.createElement('span');
    name.className = 'tier-name';
    name.textContent = copy.name;

    const badges = document.createElement('div');
    badges.className = 'tier-badges';

    const tierBadge = document.createElement('span');
    tierBadge.className = 'badge';
    tierBadge.textContent = copy.badge;
    badges.appendChild(tierBadge);

    if (spec.id === recommended) {
      const recBadge = document.createElement('span');
      recBadge.className = 'badge rec';
      recBadge.textContent = t.recommendedBadge;
      badges.appendChild(recBadge);
    }

    top.appendChild(name);
    top.appendChild(badges);

    const sub = document.createElement('span');
    sub.className = 'tier-sub';
    sub.textContent = copy.subtitle;

    btn.appendChild(top);
    btn.appendChild(sub);

    btn.addEventListener('click', () => {
      void updateSettings({ tier: spec.id as HardwareTierId });
    });

    container.appendChild(btn);
  }
}

function renderControls(): void {
  byId<HTMLInputElement>('chk-dubbing').checked = settings.enableDubbing;
  byId<HTMLInputElement>('chk-subtitles').checked = settings.enableSubtitles;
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

  const dot = byId('status-dot');
  dot.className = `status-dot ${status}`;
  byId('status-text').textContent = t.statusLabels[status];

  const meter = byId('audio-meter');
  meter.style.width = `${Math.round((state?.audioLevel ?? 0) * 100)}%`;

  const cta = byId<HTMLButtonElement>('btn-toggle-dub');
  cta.textContent = running ? t.stopDubbing : t.startDubbing;
  cta.classList.toggle('running', running);

  const hwPill = byId('hardware-pill');
  if (state?.hardware) {
    hwPill.textContent = state.hardware.hasWebGPU ? t.webgpuYes : t.webgpuNo;
  } else {
    hwPill.textContent = '...';
  }

  for (const stage of ['asr', 'mt', 'tts'] as const) {
    const progress = state?.models[stage]?.progress ?? 0;
    byId(`pct-${stage}`).textContent = `${progress}%`;
    byId(`bar-${stage}`).style.width = `${progress}%`;
  }

  if (state?.lastError) {
    showError(state.lastError);
  }

  const list = byId('transcript-list');
  list.innerHTML = '';
  const items = state?.recentSubtitles ?? [];
  if (items.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'tier-sub';
    empty.textContent = t.noTranscriptYet;
    list.appendChild(empty);
  } else {
    for (const item of items) {
      const card = document.createElement('div');
      card.className = 'transcript-item';

      const target = document.createElement('div');
      target.className = 'transcript-target';
      target.dir = isRtlLanguage(item.targetLang) ? 'rtl' : 'ltr';
      target.textContent = item.translatedText;
      card.appendChild(target);

      const src = document.createElement('div');
      src.className = 'transcript-source';
      src.dir = isRtlLanguage(item.sourceLang) ? 'rtl' : 'ltr';
      src.textContent = `${item.sourceText} (${item.latencyMs}ms)`;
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
  renderI18n();
}

async function handleToggleDubbing(): Promise<void> {
  const t = getTranslations(settings.uiLanguage);
  showError(null);

  if (state?.isRunning) {
    await chrome.runtime.sendMessage({ type: 'AVADUB_STOP' } satisfies RuntimeMessage);
    await syncState();
    return;
  }

  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!activeTab || typeof activeTab.id !== 'number') {
    showError(t.errorNoActiveTab);
    return;
  }

  if (
    activeTab.url &&
    (activeTab.url.startsWith('chrome://') ||
      activeTab.url.startsWith('chrome-extension://') ||
      activeTab.url.startsWith('edge://'))
  ) {
    showError(t.errorProtectedTab);
    return;
  }

  const res = (await chrome.runtime.sendMessage({
    type: 'AVADUB_START_TAB',
    tabId: activeTab.id,
    settings,
  } satisfies RuntimeMessage)) as { ok?: boolean; error?: string };

  if (!res?.ok) {
    showError(res?.error || 'Failed to start dubbing');
  }
  await syncState();
}

function switchTab(tab: 'local' | 'api'): void {
  activeTabPanel = tab;
  byId('tab-local').classList.toggle('active', activeTabPanel === 'local');
  byId('tab-api').classList.toggle('active', activeTabPanel === 'api');
  byId('tab-local').setAttribute('aria-selected', String(activeTabPanel === 'local'));
  byId('tab-api').setAttribute('aria-selected', String(activeTabPanel === 'api'));
  byId('panel-local').classList.toggle('hidden', activeTabPanel !== 'local');
  byId('panel-api').classList.toggle('hidden', activeTabPanel !== 'api');
}

function bindEvents(): void {
  byId('btn-ui-fa').addEventListener('click', () => {
    void updateSettings({ uiLanguage: 'fa' as UiLanguage });
  });
  byId('btn-ui-en').addEventListener('click', () => {
    void updateSettings({ uiLanguage: 'en' as UiLanguage });
  });

  byId<HTMLSelectElement>('select-source-lang').addEventListener('change', (e) => {
    const val = (e.target as HTMLSelectElement).value as LanguageCode;
    void updateSettings({ sourceLang: val });
  });
  byId<HTMLSelectElement>('select-target-lang').addEventListener('change', (e) => {
    const val = (e.target as HTMLSelectElement).value as Exclude<LanguageCode, 'auto'>;
    void updateSettings({ targetLang: val });
  });

  byId('btn-swap-lang').addEventListener('click', () => {
    const nextSource: LanguageCode = settings.targetLang;
    const nextTarget: Exclude<LanguageCode, 'auto'> =
      settings.sourceLang === 'fa' ? 'fa' : 'en';
    void updateSettings({
      sourceLang: nextSource,
      targetLang: nextTarget === nextSource ? (nextSource === 'fa' ? 'en' : 'fa') : nextTarget,
    });
  });

  byId('btn-toggle-dub').addEventListener('click', () => {
    void handleToggleDubbing();
  });

  byId('tab-local').addEventListener('click', () => switchTab('local'));
  byId('tab-api').addEventListener('click', () => switchTab('api'));

  byId<HTMLInputElement>('chk-dubbing').addEventListener('change', (e) => {
    void updateSettings({ enableDubbing: (e.target as HTMLInputElement).checked });
  });
  byId<HTMLInputElement>('chk-subtitles').addEventListener('change', (e) => {
    void updateSettings({ enableSubtitles: (e.target as HTMLInputElement).checked });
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

  byId('btn-preload').addEventListener('click', () => {
    showError(null);
    void chrome.runtime
      .sendMessage({
        type: 'AVADUB_PRELOAD_TIER',
        tier: settings.tier,
        settings,
      } satisfies RuntimeMessage)
      .then((res) => {
        if (res && !res.ok) showError(res.error || 'Preload failed');
      });
  });

  byId('btn-clear-cache').addEventListener('click', () => {
    void chrome.runtime
      .sendMessage({ type: 'AVADUB_CLEAR_CACHE' } satisfies RuntimeMessage)
      .then(() => {
        const note = byId('cache-note');
        note.textContent = getTranslations(settings.uiLanguage).cacheCleared;
        note.classList.remove('hidden');
        window.setTimeout(() => note.classList.add('hidden'), 3000);
        return syncState();
      });
  });
}

async function init(): Promise<void> {
  bindEvents();
  await syncState();

  if (!state?.hardware) {
    void chrome.runtime
      .sendMessage({ type: 'AVADUB_DETECT_HARDWARE' } satisfies RuntimeMessage)
      .then(() => syncState());
  }

  window.setInterval(() => {
    void syncState();
  }, 500);
}

void init();
