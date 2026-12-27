import type { HardwareTierId, SessionStatus, UiLanguage } from './types';

export interface Translations {
  appName: string;
  tabLive: string;
  tabModels: string;
  tabApi: string;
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
  pillDub: string;
  pillSubtitles: string;
  pillYtCc: string;
  mixerTitle: string;
  showSourceSubtitle: string;
  originalVolume: string;
  dubVolume: string;
  dubRate: string;
  modelsSummaryReady: string;
  modelsSummaryMissing: string;
  manageModelsLink: string;
  presetLabel: string;
  recommendedShort: string;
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
  modelReadyLive: string;
  modelError: string;
  deleteModelBtn: string;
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
  apiComingSoonTitle: string;
  apiComingSoonBody: string;
  apiProvidersList: string[];
  errorNoActiveTab: string;
  errorProtectedTab: string;
  footerPrivacy: string;
}

export const I18N: Record<UiLanguage, Translations> = {
  fa: {
    appName: 'آواداب',
    tabLive: 'پخش زنده',
    tabModels: 'مدل‌ها',
    tabApi: 'API آنلاین',
    startDubbing: 'شروع دوبله زنده',
    startWithDownload: 'دانلود و شروع دوبله',
    stopDubbing: 'توقف دوبله',
    sourceLanguage: 'زبان ویدیو',
    targetLanguage: 'ترجمه به',
    langAuto: 'خودکار',
    langEn: 'انگلیسی',
    langFa: 'فارسی',
    swapLanguages: 'جابه‌جایی زبان‌ها',
    webgpuShort: 'WebGPU',
    cpuShort: 'CPU',
    pillDub: 'صدا',
    pillSubtitles: 'زیرنویس',
    pillYtCc: 'زیرنویس یوتیوب',
    mixerTitle: 'تنظیمات صدا و سرعت',
    showSourceSubtitle: 'نمایش متن اصلی کنار ترجمه',
    originalVolume: 'صدای اصلی ویدیو',
    dubVolume: 'صدای دوبله',
    dubRate: 'سرعت گفتار',
    modelsSummaryReady: 'مدل‌ها آماده و محلی',
    modelsSummaryMissing: 'نیاز به دانلود اولیه',
    manageModelsLink: 'تغییر مدل',
    presetLabel: 'سطح پیشنهادی',
    recommendedShort: 'پیشنهادی',
    tierShort: {
      'ultra-light': 'سبک',
      balanced: 'متعادل',
      'high-quality': 'دقیق',
      'max-quality': 'حداکثر',
    },
    tiers: {
      'ultra-light': {
        name: 'سبک (سیستم‌های ضعیف)',
        subtitle: 'Whisper Tiny + NLLB-200 + صدای سیستم',
      },
      balanced: {
        name: 'متعادل (لپ‌تاپ معمولی)',
        subtitle: 'Whisper Base + NLLB-200 + صدای عصبی فارسی Piper',
      },
      'high-quality': {
        name: 'دقیق (GPU / اپل سیلیکون)',
        subtitle: 'Whisper Small + NLLB-200 + صدای عصبی Piper',
      },
      'max-quality': {
        name: 'حداکثر کیفیت (GPU قوی)',
        subtitle: 'Whisper Large v3 Turbo + NLLB-200 + صدای Piper',
      },
    },
    modelsHint:
      'با انتخاب مدل‌ها دانلود خودکار انجام نمی‌شود؛ هر زمان آماده بودید دکمه دانلود را بزنید.',
    stageAsr: 'تشخیص گفتار (ASR)',
    stageMt: 'مترجم (MT)',
    stageTts: 'صدای دوبله (TTS)',
    modelCached: 'دانلود شده',
    modelBuiltIn: 'داخلی (۰ MB)',
    modelNeedsDownload: 'دانلود نشده',
    modelDownloading: 'دانلود',
    modelReadyLive: 'آماده',
    modelError: 'خطا',
    deleteModelBtn: 'حذف',
    preloadModels: 'دانلود مدل‌های انتخاب‌شده',
    downloadingModelsBtn: 'در حال دانلود...',
    modelsReadyBtn: 'همه مدل‌ها آماده هستند ✓',
    storageTitle: 'حافظه محلی مرورگر',
    storageLocationPath:
      'ذخیره در حافظه امن افزونه مرورگر: Cache API (transformers-cache) و OPFS (avadub-piper). قابل پاک‌سازی از همین‌جا یا brave://settings/content/all.',
    clearCache: 'پاک کردن همه',
    cacheCleared: 'همه مدل‌های محلی پاک شدند.',
    modelDeleted: 'مدل انتخاب‌شده حذف شد.',
    statusLabels: {
      idle: 'آماده اجرا',
      starting: 'در حال اتصال به تب...',
      downloading: 'در حال دانلود مدل‌ها...',
      listening: 'در حال گوش دادن...',
      processing: 'در حال ترجمه...',
      speaking: 'در حال پخش دوبله...',
      error: 'خطا رخ داد',
    },
    livePreviewTitle: 'ترجمه‌های زنده',
    noTranscriptYet: 'ویدیویی پخش کنید و «شروع دوبله زنده» را بزنید.',
    apiComingSoonTitle: 'کلید API آنلاین (مرحله ۲)',
    apiComingSoonBody:
      'به‌زودی می‌توانید کلید شخصی خود را برای سرعت و کیفیت بالاتر اضافه کنید:',
    apiProvidersList: [
      'Google Gemini Live API (دوبله زنده صوت به صوت با تلفظ دقیق فارسی)',
      'ElevenLabs Streaming TTS (صداهای بسیار طبیعی فارسی)',
      'OpenAI Realtime / Compatible Endpoints',
    ],
    errorNoActiveTab: 'تب فعالی پیدا نشد. ابتدا یک ویدیو باز کنید.',
    errorProtectedTab: 'ضبط صدای صفحات سیستمی (chrome:// یا brave://) مجاز نیست.',
    footerPrivacy: '۱۰۰٪ محلی و متن‌باز — بدون ارسال صدا به سرور',
  },
  en: {
    appName: 'AvaDub',
    tabLive: 'Live',
    tabModels: 'Models',
    tabApi: 'Cloud API',
    startDubbing: 'Start Live Dubbing',
    startWithDownload: 'Download & Start',
    stopDubbing: 'Stop Dubbing',
    sourceLanguage: 'Video',
    targetLanguage: 'Translate to',
    langAuto: 'Auto',
    langEn: 'English',
    langFa: 'Persian (فارسی)',
    swapLanguages: 'Swap languages',
    webgpuShort: 'WebGPU',
    cpuShort: 'CPU',
    pillDub: 'Voice',
    pillSubtitles: 'Subtitles',
    pillYtCc: 'YouTube CC',
    mixerTitle: 'Audio Mixer & Speed',
    showSourceSubtitle: 'Show original text with subtitles',
    originalVolume: 'Video volume',
    dubVolume: 'Dub volume',
    dubRate: 'Speech speed',
    modelsSummaryReady: 'Local models ready',
    modelsSummaryMissing: 'Initial download needed',
    manageModelsLink: 'Change',
    presetLabel: 'Hardware Preset',
    recommendedShort: 'Rec',
    tierShort: {
      'ultra-light': 'Light',
      balanced: 'Balanced',
      'high-quality': 'High',
      'max-quality': 'Max',
    },
    tiers: {
      'ultra-light': {
        name: 'Light (Low-End PC)',
        subtitle: 'Whisper Tiny + NLLB-200 + OS Voice',
      },
      balanced: {
        name: 'Balanced (Standard Laptop)',
        subtitle: 'Whisper Base + NLLB-200 + Piper Persian Neural Voice',
      },
      'high-quality': {
        name: 'High (GPU / Apple Silicon)',
        subtitle: 'Whisper Small + NLLB-200 + Piper Neural Voice',
      },
      'max-quality': {
        name: 'Max (High-End GPU)',
        subtitle: 'Whisper Large v3 Turbo + NLLB-200 + Piper Voice',
      },
    },
    modelsHint:
      'Picking models never downloads automatically. Review sizes first, then click Download.',
    stageAsr: 'Speech-to-Text (ASR)',
    stageMt: 'Translator (MT)',
    stageTts: 'Dubbing Voice (TTS)',
    modelCached: 'Saved',
    modelBuiltIn: 'Built-in (0 MB)',
    modelNeedsDownload: 'Not downloaded',
    modelDownloading: 'Downloading',
    modelReadyLive: 'Ready',
    modelError: 'Error',
    deleteModelBtn: 'Delete',
    preloadModels: 'Download Selected Models',
    downloadingModelsBtn: 'Downloading...',
    modelsReadyBtn: 'All Selected Models Ready ✓',
    storageTitle: 'Browser Local Storage',
    storageLocationPath:
      'Stored in Brave/Chrome sandboxed extension storage: Cache API (transformers-cache) & OPFS (avadub-piper). Remove models here or via brave://settings/content/all.',
    clearCache: 'Clear All',
    cacheCleared: 'All local models removed.',
    modelDeleted: 'Model removed from storage.',
    statusLabels: {
      idle: 'Ready',
      starting: 'Connecting to tab...',
      downloading: 'Downloading models...',
      listening: 'Listening...',
      processing: 'Translating...',
      speaking: 'Speaking...',
      error: 'Error',
    },
    livePreviewTitle: 'Live Transcript',
    noTranscriptYet: 'Play a video and click "Start Live Dubbing".',
    apiComingSoonTitle: 'Bring Your Own API Key (Phase 2)',
    apiComingSoonBody:
      'Coming next—plug in your own keys for ultra-low latency and natural Persian prosody:',
    apiProvidersList: [
      'Google Gemini Live API (native speech-to-speech Persian dubbing)',
      'ElevenLabs Streaming TTS (studio-grade Persian voices)',
      'OpenAI Realtime / Compatible endpoints',
    ],
    errorNoActiveTab: 'No active tab found. Open a video tab first.',
    errorProtectedTab: 'Cannot capture protected browser pages (chrome:// or brave://).',
    footerPrivacy: '100% Local & Open Source — Audio stays on your device',
  },
};

export function getTranslations(lang: UiLanguage): Translations {
  return I18N[lang] ?? I18N.en;
}

export function getDirection(lang: UiLanguage): 'rtl' | 'ltr' {
  return lang === 'fa' ? 'rtl' : 'ltr';
}
