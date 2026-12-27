import type { HardwareTierId, OutputMode, SessionStatus, UiLanguage } from './types';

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
    mixerTitle: 'تنظیمات همگام‌سازی و صدا',
    autoPauseVideo: 'توقف خودکار ویدیو تا آماده شدن مدل‌ها',
    smartSyncPause: 'مکث هوشمند ویدیو هنگام پخش دوبله (جلوگیری از تداخل)',
    useYoutubeCaptions: 'آزمایشی: استفاده از زیرنویس انگلیسی یوتیوب (CC)',
    showSourceSubtitle: 'نمایش متن اصلی کنار زیرنویس فارسی',
    originalVolume: 'صدای اصلی ویدیو',
    dubVolume: 'صدای دوبله',
    dubRate: 'سرعت گفتار (بدون تغییر لحن)',
    modelsSummaryReady: 'مدل‌های محلی آماده',
    modelsSummaryMissing: 'نیاز به دانلود اولیه',
    manageModelsLink: 'تغییر مدل',
    presetLabel: 'سطح پیشنهادی',
    tierShort: {
      'ultra-light': 'سبک',
      balanced: 'متعادل',
      'high-quality': 'دقیق',
      'max-quality': 'حداکثر',
    },
    tiers: {
      'ultra-light': {
        name: 'سبک (سیستم ضعیف)',
        subtitle: 'Whisper Tiny + NLLB-200 + صدای سیستم',
      },
      balanced: {
        name: 'متعادل (لپ‌تاپ معمولی)',
        subtitle: 'Whisper Base + Gemma 3 1B + صدای مانا',
      },
      'high-quality': {
        name: 'دقیق (GPU / مک)',
        subtitle: 'Whisper Small + Qwen 2.5 1.5B + صدای مانا',
      },
      'max-quality': {
        name: 'حداکثر کیفیت (GPU قوی)',
        subtitle: 'Whisper Large v3 Turbo + Qwen 2.5 3B + صدای مانا',
      },
    },
    modelsHint:
      'همه مدل‌ها ۱۰۰٪ داخل مرورگر اجرا می‌شوند (بدون نصب برنامه جانبی). برای فارسی طبیعی‌تر روی سیستم قوی، Gemma 3 یا Qwen 2.5 را انتخاب کنید.',
    stageAsr: 'تشخیص گفتار (ASR)',
    stageMt: 'مترجم محلی (MT)',
    stageTts: 'صدای دوبله (TTS)',
    modelCached: 'ذخیره شده',
    modelBuiltIn: 'محلی (۰ MB مرورگر)',
    modelNeedsDownload: 'دانلود نشده',
    modelDownloading: 'دانلود',
    modelLoadingCache: 'بارگذاری از حافظه',
    modelReadyLive: 'آماده',
    modelError: 'خطا',
    deleteModelBtn: 'حذف',
    preloadModels: 'دانلود مدل‌های انتخاب‌شده',
    downloadingModelsBtn: 'در حال دانلود...',
    modelsReadyBtn: 'مدل‌های انتخاب‌شده آماده هستند ✓',
    storageTitle: 'حافظه محلی مرورگر',
    storageLocationPath:
      'ذخیره در حافظه امن افزونه Brave/Chrome: Cache API (transformers-cache) و OPFS (avadub-piper). قابل حذف از همین‌جا یا brave://settings/content/all.',
    clearCache: 'پاک کردن همه',
    cacheCleared: 'همه مدل‌های محلی پاک شدند.',
    modelDeleted: 'مدل از حافظه مرورگر حذف شد.',
    statusLabels: {
      idle: 'آماده اجرا',
      starting: 'در حال اتصال به تب...',
      downloading: 'در حال آماده‌سازی مدل‌ها...',
      listening: 'در حال گوش دادن به صدا...',
      processing: 'در حال ترجمه...',
      speaking: 'در حال پخش دوبله...',
      error: 'خطا رخ داد',
    },
    livePreviewTitle: 'ترجمه‌های اخیر',
    noTranscriptYet: 'ویدیویی باز کنید و «شروع ترجمه زنده» را بزنید.',
    logsTitle: 'گزارش‌های عیب‌یابی و زمان‌بندی (Dev)',
    logsEmpty: 'هنوز گزارشی ثبت نشده است.',
    copyLogs: 'کپی گزارش',
    logsCopied: 'گزارش با موفقیت کپی شد.',
    reportGitHub: 'ارسال خطا در GitHub',
    clearLogs: 'پاک کردن',
    errorNoActiveTab: 'تب فعالی پیدا نشد. ابتدا یک ویدیو باز کنید.',
    errorProtectedTab: 'ضبط صدای صفحات سیستمی (chrome:// یا brave://) مجاز نیست.',
    footerPrivacy: '۱۰۰٪ محلی و متن‌باز — بدون ارسال صدا به سرور خارجی',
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
    mixerTitle: 'Sync & Audio Controls',
    autoPauseVideo: 'Auto-pause video while models load',
    smartSyncPause: 'Smart-pause video while dub speaks (prevents overlap)',
    useYoutubeCaptions: 'Experimental: Use YouTube English CC captions',
    showSourceSubtitle: 'Show original text alongside Persian subtitle',
    originalVolume: 'Video volume',
    dubVolume: 'Dub volume',
    dubRate: 'Speech speed (pitch-preserving)',
    modelsSummaryReady: 'Local models ready',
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
        name: 'Light (Low-End PC)',
        subtitle: 'Whisper Tiny + NLLB-200 + OS Voice',
      },
      balanced: {
        name: 'Balanced (Standard Laptop)',
        subtitle: 'Whisper Base + Gemma 3 1B + Mana Persian Voice',
      },
      'high-quality': {
        name: 'High (GPU / Apple Silicon)',
        subtitle: 'Whisper Small + Qwen 2.5 1.5B + Mana Voice',
      },
      'max-quality': {
        name: 'Max (High-End GPU)',
        subtitle: 'Whisper Large v3 Turbo + Qwen 2.5 3B + Mana Voice',
      },
    },
    modelsHint:
      '100% browser-native (no external apps). For natural Persian on a GPU laptop, pick Gemma 3 1B or Qwen 2.5 1.5B/3B.',
    stageAsr: 'Speech-to-Text (ASR)',
    stageMt: 'Local Translator (MT)',
    stageTts: 'Dubbing Voice (TTS)',
    modelCached: 'Saved',
    modelBuiltIn: 'Local (0 MB browser)',
    modelNeedsDownload: 'Not downloaded',
    modelDownloading: 'Downloading',
    modelLoadingCache: 'Loading from cache',
    modelReadyLive: 'Ready',
    modelError: 'Error',
    deleteModelBtn: 'Delete',
    preloadModels: 'Download Selected Models',
    downloadingModelsBtn: 'Downloading...',
    modelsReadyBtn: 'Selected Models Ready ✓',
    storageTitle: 'Browser Local Storage',
    storageLocationPath:
      'Stored in Brave/Chrome sandboxed extension storage: Cache API (transformers-cache) & OPFS (avadub-piper). Remove models here or via brave://settings/content/all.',
    clearCache: 'Clear All',
    cacheCleared: 'All local models removed.',
    modelDeleted: 'Model removed from storage.',
    statusLabels: {
      idle: 'Ready',
      starting: 'Connecting to tab...',
      downloading: 'Preparing models...',
      listening: 'Listening...',
      processing: 'Translating...',
      speaking: 'Speaking...',
      error: 'Error',
    },
    livePreviewTitle: 'Live Transcript',
    noTranscriptYet: 'Play a video and click "Start Live".',
    logsTitle: 'Diagnostic Logs & Stage Timings (Dev)',
    logsEmpty: 'No events logged yet.',
    copyLogs: 'Copy Log',
    logsCopied: 'Diagnostic report copied to clipboard.',
    reportGitHub: 'Report on GitHub',
    clearLogs: 'Clear',
    errorNoActiveTab: 'No active tab found. Open a video tab first.',
    errorProtectedTab: 'Cannot capture protected browser pages (chrome:// or brave://).',
    footerPrivacy: '100% Local & Open Source — No audio leaves your device',
  },
};

export function getTranslations(lang: UiLanguage): Translations {
  return I18N[lang] ?? I18N.en;
}

export function getDirection(lang: UiLanguage): 'rtl' | 'ltr' {
  return lang === 'fa' ? 'rtl' : 'ltr';
}
