import type {
  HardwareTierId,
  LiveStep,
  ModelsMemoryState,
  OutputMode,
  SessionStatus,
  UiLanguage,
} from './types';

export interface Translations {
  appName: string;
  tabLive: string;
  tabModels: string;
  tabLogs: string;
  modeLabels: Record<OutputMode, string>;
  startDubbing: string;
  startWithDownload: string;
  stopDubbing: string;
  sourceLanguage: string;
  targetLanguage: string;
  langAuto: string;
  langEn: string;
  langFa: string;
  swapLanguages: string;
  webgpuShort: string;
  cpuShort: string;
  stepHear: string;
  stepText: string;
  stepTranslate: string;
  stepVoice: string;
  stepSkipped: string;
  heardLabel: string;
  translatedLabel: string;
  waitingSpeech: string;
  stepHeadlines: Record<LiveStep, string>;
  memoryStateLabels: Record<ModelsMemoryState, string>;
  mixerTitle: string;
  autoPauseVideo: string;
  smartSyncPause: string;
  useYoutubeCaptions: string;
  showSourceSubtitle: string;
  originalVolume: string;
  dubVolume: string;
  dubRate: string;
  modelsSummaryReady: string;
  modelsSummaryMissing: string;
  manageModelsLink: string;
  presetLabel: string;
  tierShort: Record<HardwareTierId, string>;
  tiers: Record<HardwareTierId, { name: string; subtitle: string }>;
  modelsHint: string;
  stageAsr: string;
  stageMt: string;
  stageTts: string;
  modelCached: string;
  modelBuiltIn: string;
  modelNeedsDownload: string;
  modelDownloading: string;
  modelLoadingCache: string;
  modelReadyLive: string;
  modelError: string;
  deleteModelBtn: string;
  testVoiceBtn: string;
  testingVoiceBtn: string;
  exportSrtBtn: string;
  noSubtitlesToExport: string;
  preloadModels: string;
  downloadingModelsBtn: string;
  modelsReadyBtn: string;
  storageTitle: string;
  storageLocationPath: string;
  clearCache: string;
  cacheCleared: string;
  modelDeleted: string;
  statusLabels: Record<SessionStatus, string>;
  livePreviewTitle: string;
  noTranscriptYet: string;
  logsTitle: string;
  logsEmpty: string;
  copyLogs: string;
  logsCopied: string;
  reportGitHub: string;
  clearLogs: string;
  errorNoActiveTab: string;
  errorProtectedTab: string;
  onboardingTitle: string;
  onboardingBody: string;
  onboardingCta: string;
  demoBtn: string;
  demoRunningBtn: string;
  sourceModeSrt: string;
  sourceModeLiveAudio: string;
  providerLocal: string;
  providerGemini: string;
  providerOpenAi: string;
  providerElevenLabs: string;
  apiPresetsTitle: string;
  presetHybridFree: string;
  presetGeminiStudio: string;
  presetProStudio: string;
  presetAllLocal: string;
  geminiCardTitle: string;
  geminiKeyPlaceholder: string;
  geminiGetKeyLink: string;
  moreKeysTitle: string;
  openaiKeyPlaceholder: string;
  elevenlabsKeyPlaceholder: string;
  apiBadgeActive: string;
  footerPrivacy: string;
}

export const I18N: Record<UiLanguage, Translations> = {
  fa: {
    appName: 'آواداب',
    tabLive: 'پخش زنده',
    tabModels: 'مدل‌ها',
    tabLogs: 'گزارش‌ها',
    modeLabels: {
      subtitles: 'فقط زیرنویس',
      'dub-and-subtitles': 'دوبله + زیرنویس',
      'dub-only': 'فقط صدا',
    },
    startDubbing: 'شروع ترجمه زنده',
    startWithDownload: 'دانلود و شروع',
    stopDubbing: 'توقف',
    sourceLanguage: 'زبان ویدیو',
    targetLanguage: 'ترجمه به',
    langAuto: 'خودکار',
    langEn: 'انگلیسی',
    langFa: 'فارسی',
    swapLanguages: 'جابه‌جایی زبان‌ها',
    webgpuShort: 'WebGPU',
    cpuShort: 'CPU',
    stepHear: '۱. شنیدن',
    stepText: '۲. متن',
    stepTranslate: '۳. ترجمه',
    stepVoice: '۴. صدا',
    stepSkipped: 'خاموش',
    heardLabel: 'شنیده شد',
    translatedLabel: 'فارسی',
    waitingSpeech: 'منتظر صدای گفتار ویدیو...',
    stepHeadlines: {
      idle: 'آماده شروع روی این تب',
      downloading: 'در حال دانلود مدل‌ها از اینترنت...',
      'loading-cache': 'در حال بارگذاری مدل از حافظه محلی به رم...',
      hearing: 'در حال گوش دادن به صدای ویدیو...',
      transcribing: 'تبدیل گفتار ویدیو به متن (Whisper)...',
      translating: 'در حال ترجمه به فارسی...',
      speaking: 'در حال پخش صدای فارسی...',
      error: 'خطایی رخ داد',
    },
    memoryStateLabels: {
      unloaded: 'خارج از رم',
      downloading: 'در حال دانلود',
      'loading-cache': 'بارگذاری از حافظه',
      'warm-ram': 'آماده در رم ⚡',
    },
    mixerTitle: 'تنظیمات همگام‌سازی و صدا',
    autoPauseVideo: 'توقف خودکار ویدیو تا آماده شدن مدل‌ها',
    smartSyncPause: 'مکث هوشمند ویدیو هنگام پخش دوبله',
    useYoutubeCaptions: 'آزمایشی: استفاده از زیرنویس انگلیسی یوتیوب (CC)',
    showSourceSubtitle: 'نمایش متن اصلی کنار زیرنویس فارسی',
    originalVolume: 'صدای اصلی ویدیو',
    dubVolume: 'صدای دوبله',
    dubRate: 'سرعت گفتار',
    modelsSummaryReady: 'مدل‌ها ذخیره و آماده',
    modelsSummaryMissing: 'نیاز به دانلود اولیه',
    manageModelsLink: 'تغییر',
    presetLabel: 'سطح سخت‌افزار',
    tierShort: {
      'ultra-light': 'سبک',
      balanced: 'متعادل',
      'high-quality': 'دقیق',
      'max-quality': 'حداکثر',
    },
    tiers: {
      'ultra-light': {
        name: 'سبک (CPU)',
        subtitle: 'Whisper Tiny + NLLB-200 + صدای سیستم',
      },
      balanced: {
        name: 'متعادل (پیشنهادی)',
        subtitle: 'Whisper Base + NLLB-200 + صدای مانا',
      },
      'high-quality': {
        name: 'دقیق (GPU / مک)',
        subtitle: 'Whisper Small + Gemma 2 2B WebLLM + صدای مانا',
      },
      'max-quality': {
        name: 'حداکثر کیفیت (رم ۱۶+ / GPU قوی)',
        subtitle: 'Whisper Large v3 Turbo + Gemma 2 9B WebLLM + صدای مانا',
      },
    },
    modelsHint:
      'همه مدل‌ها ۱۰۰٪ داخل مرورگر ذخیره و اجرا می‌شوند. انتخاب مدل باعث دانلود خودکار نمی‌شود.',
    stageAsr: 'تشخیص گفتار (ASR)',
    stageMt: 'مترجم محلی (MT)',
    stageTts: 'صدای فارسی (TTS)',
    modelCached: 'ذخیره روی دیسک',
    modelBuiltIn: 'داخلی (۰ MB)',
    modelNeedsDownload: 'دانلود نشده',
    modelDownloading: 'دانلود',
    modelLoadingCache: 'بارگذاری از حافظه',
    modelReadyLive: 'آماده در رم',
    modelError: 'خطا',
    deleteModelBtn: 'حذف',
    testVoiceBtn: '▶ تست',
    testingVoiceBtn: 'پخش...',
    exportSrtBtn: 'دانلود SRT',
    noSubtitlesToExport: 'هنوز زیرنویسی برای دانلود ثبت نشده است.',
    preloadModels: 'دانلود مدل‌های انتخاب‌شده',
    downloadingModelsBtn: 'در حال آماده‌سازی...',
    modelsReadyBtn: 'همه مدل‌های انتخاب‌شده آماده هستند ✓',
    storageTitle: 'حافظه محلی مرورگر',
    storageLocationPath:
      'محل ذخیره: حافظه امن افزونه Brave/Chrome (Cache API: transformers-cache و OPFS: avadub-piper). هر زمان خواستید از همین‌جا پاک کنید.',
    clearCache: 'پاک کردن همه',
    cacheCleared: 'همه مدل‌های محلی پاک شدند.',
    modelDeleted: 'مدل از حافظه حذف شد.',
    statusLabels: {
      idle: 'آماده',
      starting: 'بارگذاری...',
      downloading: 'دانلود...',
      listening: 'گوش دادن',
      processing: 'ترجمه...',
      speaking: 'پخش صدا',
      error: 'خطا',
    },
    livePreviewTitle: 'تاریخچه جملات',
    noTranscriptYet: 'ویدیویی پخش کنید و دکمه شروع را بزنید.',
    logsTitle: 'گزارش زنده عملکرد و خطاها',
    logsEmpty: 'هنوز رویدادی ثبت نشده است.',
    copyLogs: 'کپی گزارش',
    logsCopied: 'گزارش کپی شد.',
    reportGitHub: 'ارسال در GitHub',
    clearLogs: 'پاک کردن',
    errorNoActiveTab: 'تب ویدیوی فعالی پیدا نشد.',
    errorProtectedTab: 'صفحات سیستمی مرورگر قابل ضبط نیستند.',
    onboardingTitle: 'اولین اجرا؟ شروع سریع در ۲ کلیک',
    onboardingBody: 'مدل‌ها فقط یک‌بار روی مرورگر ذخیره می‌شوند و برای همیشه محلی اجرا می‌شوند.',
    onboardingCta: 'دانلود بسته پیشنهادی',
    demoBtn: '▶ تست ۳ ثانیه‌ای',
    demoRunningBtn: 'در حال تست...',
    sourceModeSrt: 'از زیرنویس SRT (بدون تاخیر)',
    sourceModeLiveAudio: 'شنیدن زنده صدا (لحظه‌ای)',
    providerLocal: 'محلی',
    providerGemini: 'Gemini',
    providerOpenAi: 'OpenAI',
    providerElevenLabs: 'ElevenLabs',
    apiPresetsTitle: 'پیشنهادهای ترکیبی و API (۱ کلیک)',
    presetHybridFree: 'ترکیبی رایگان ★',
    presetGeminiStudio: 'جمنای کامل',
    presetProStudio: 'استودیو ElevenLabs',
    presetAllLocal: '۱۰۰٪ محلی',
    geminiCardTitle: 'کلیدهای API (فقط روی دستگاه شما)',
    geminiKeyPlaceholder: 'کلید رایگان Google Gemini (AIza...)',
    geminiGetKeyLink: 'کلید رایگان Gemini',
    moreKeysTitle: 'کلیدهای بیشتر (OpenAI / ElevenLabs)',
    openaiKeyPlaceholder: 'کلید OpenAI (sk-...)',
    elevenlabsKeyPlaceholder: 'کلید ElevenLabs',
    apiBadgeActive: 'API (۰ MB)',
    footerPrivacy: 'محلی روی مرورگر یا کلید شخصی شما — بدون سرور واسطه',
  },
  en: {
    appName: 'AvaDub',
    tabLive: 'Live',
    tabModels: 'Models',
    tabLogs: 'Logs',
    modeLabels: {
      subtitles: 'Subtitles',
      'dub-and-subtitles': 'Dub + Sub',
      'dub-only': 'Dub Only',
    },
    startDubbing: 'Start Live',
    startWithDownload: 'Download & Start',
    stopDubbing: 'Stop',
    sourceLanguage: 'Video',
    targetLanguage: 'Translate to',
    langAuto: 'Auto',
    langEn: 'English',
    langFa: 'Persian (فارسی)',
    swapLanguages: 'Swap languages',
    webgpuShort: 'WebGPU',
    cpuShort: 'CPU',
    stepHear: '1. Hear',
    stepText: '2. Text',
    stepTranslate: '3. Persian',
    stepVoice: '4. Voice',
    stepSkipped: 'Off',
    heardLabel: 'Heard',
    translatedLabel: 'Persian',
    waitingSpeech: 'Waiting for speech from video...',
    stepHeadlines: {
      idle: 'Ready on this tab',
      downloading: 'Downloading models from Hugging Face...',
      'loading-cache': 'Loading saved models from disk into RAM...',
      hearing: 'Listening to video audio...',
      transcribing: 'Converting speech to text (Whisper)...',
      translating: 'Translating into Persian...',
      speaking: 'Playing dubbed Persian voice...',
      error: 'Something went wrong',
    },
    memoryStateLabels: {
      unloaded: 'Not in RAM',
      downloading: 'Downloading',
      'loading-cache': 'Loading Cache',
      'warm-ram': 'Warm in RAM ⚡',
    },
    mixerTitle: 'Sync & Audio Controls',
    autoPauseVideo: 'Auto-pause video while models load',
    smartSyncPause: 'Smart-pause video while dub speaks',
    useYoutubeCaptions: 'Experimental: Use YouTube English CC',
    showSourceSubtitle: 'Show original text alongside subtitle',
    originalVolume: 'Video volume',
    dubVolume: 'Dub volume',
    dubRate: 'Speech speed',
    modelsSummaryReady: 'Models saved locally',
    modelsSummaryMissing: 'Initial download needed',
    manageModelsLink: 'Change',
    presetLabel: 'Hardware Preset',
    tierShort: {
      'ultra-light': 'Light',
      balanced: 'Balanced',
      'high-quality': 'High',
      'max-quality': 'Max',
    },
    tiers: {
      'ultra-light': {
        name: 'Light (CPU)',
        subtitle: 'Whisper Tiny + NLLB-200 + OS Voice',
      },
      balanced: {
        name: 'Balanced (Recommended)',
        subtitle: 'Whisper Base + NLLB-200 + Mana Voice',
      },
      'high-quality': {
        name: 'High (GPU / Mac)',
        subtitle: 'Whisper Small + Gemma 2 2B WebLLM + Mana Voice',
      },
      'max-quality': {
        name: 'Max (16 GB+ RAM / Strong GPU)',
        subtitle: 'Whisper Large v3 Turbo + Gemma 2 9B WebLLM + Mana Voice',
      },
    },
    modelsHint:
      '100% browser-native. Selecting a model never downloads automatically—click Download when ready.',
    stageAsr: 'Speech (ASR)',
    stageMt: 'Translator (MT)',
    stageTts: 'Voice (TTS)',
    modelCached: 'Saved on disk',
    modelBuiltIn: 'Built-in (0 MB)',
    modelNeedsDownload: 'Not downloaded',
    modelDownloading: 'Downloading',
    modelLoadingCache: 'Loading cache',
    modelReadyLive: 'Warm in RAM',
    modelError: 'Error',
    deleteModelBtn: 'Delete',
    testVoiceBtn: '▶ Test',
    testingVoiceBtn: 'Playing...',
    exportSrtBtn: 'Export SRT',
    noSubtitlesToExport: 'No subtitles recorded yet to export.',
    preloadModels: 'Download Selected Models',
    downloadingModelsBtn: 'Preparing...',
    modelsReadyBtn: 'All Selected Models Ready ✓',
    storageTitle: 'Browser Local Storage',
    storageLocationPath:
      'Saved in Brave/Chrome sandboxed extension storage (Cache API: transformers-cache & OPFS: avadub-piper). Delete anytime here.',
    clearCache: 'Clear All',
    cacheCleared: 'All local models removed.',
    modelDeleted: 'Model deleted from storage.',
    statusLabels: {
      idle: 'Ready',
      starting: 'Loading...',
      downloading: 'Downloading...',
      listening: 'Listening',
      processing: 'Translating',
      speaking: 'Speaking',
      error: 'Error',
    },
    livePreviewTitle: 'Recent Lines',
    noTranscriptYet: 'Play a video and click "Start Live".',
    logsTitle: 'Live Diagnostics & Stage Timings',
    logsEmpty: 'No events logged yet.',
    copyLogs: 'Copy Log',
    logsCopied: 'Diagnostic log copied.',
    reportGitHub: 'Report on GitHub',
    clearLogs: 'Clear',
    errorNoActiveTab: 'No active video tab found.',
    errorProtectedTab: 'Cannot capture protected browser pages.',
    onboardingTitle: 'First time? 2-Click Starter Setup',
    onboardingBody: 'Models download once into browser storage and run 100% locally after that.',
    onboardingCta: 'Download Recommended',
    demoBtn: '▶ 3s Demo',
    demoRunningBtn: 'Testing...',
    sourceModeSrt: 'SRT Transcript (0s Lag)',
    sourceModeLiveAudio: 'Live Audio (Real-Time)',
    providerLocal: 'Local',
    providerGemini: 'Gemini',
    providerOpenAi: 'OpenAI',
    providerElevenLabs: 'ElevenLabs',
    apiPresetsTitle: 'Hybrid & API Presets (1-Click)',
    presetHybridFree: 'Hybrid Free ★',
    presetGeminiStudio: 'Gemini Studio',
    presetProStudio: 'ElevenLabs Pro',
    presetAllLocal: '100% Local',
    geminiCardTitle: 'BYOK API Keys (Stored Locally Only)',
    geminiKeyPlaceholder: 'Free Google Gemini key (AIza...)',
    geminiGetKeyLink: 'Free Gemini Key',
    moreKeysTitle: 'More API Keys (OpenAI / ElevenLabs)',
    openaiKeyPlaceholder: 'OpenAI API key (sk-...)',
    elevenlabsKeyPlaceholder: 'ElevenLabs API key',
    apiBadgeActive: 'API (0 MB)',
    footerPrivacy: 'Local in Browser or Your Own API Keys — Zero Middleman Server',
  },
};

export function getTranslations(lang: UiLanguage): Translations {
  return I18N[lang] ?? I18N.en;
}

export function getDirection(lang: UiLanguage): 'rtl' | 'ltr' {
  return lang === 'fa' ? 'rtl' : 'ltr';
}
