import type { HardwareTierId, SessionStatus, UiLanguage } from './types';

export interface Translations {
  appName: string;
  tagline: string;
  uiLangLabel: string;
  startDubbing: string;
  stopDubbing: string;
  sourceLanguage: string;
  targetLanguage: string;
  langAuto: string;
  langEn: string;
  langFa: string;
  swapLanguages: string;
  engineTabLocal: string;
  engineTabApi: string;
  tierTitle: string;
  recommendedBadge: string;
  hardwareLabel: string;
  webgpuYes: string;
  webgpuNo: string;
  tiers: Record<
    HardwareTierId,
    {
      name: string;
      subtitle: string;
      badge: string;
    }
  >;
  audioControlsTitle: string;
  enableDubbing: string;
  enableSubtitles: string;
  showSourceSubtitle: string;
  useYoutubeCaptions: string;
  originalVolume: string;
  dubVolume: string;
  dubRate: string;
  modelsTitle: string;
  modelsSubtitle: string;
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
  downloadConfirmPrefix: string;
  allModelsReadyNotice: string;
  preloadModels: string;
  downloadingModelsBtn: string;
  modelsReadyBtn: string;
  storageLocationTitle: string;
  storageLocationPath: string;
  storageUsedLabel: string;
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
    appName: 'آواداب (AvaDub)',
    tagline: 'دوبله و زیرنویس هم‌زمان و محلی ویدیوها با هوش مصنوعی',
    uiLangLabel: 'زبان منو',
    startDubbing: 'شروع دوبله زنده',
    stopDubbing: 'توقف دوبله',
    sourceLanguage: 'زبان ویدیو',
    targetLanguage: 'زبان ترجمه',
    langAuto: 'تشخیص خودکار',
    langEn: 'انگلیسی',
    langFa: 'فارسی',
    swapLanguages: 'جابه‌جایی زبان‌ها',
    engineTabLocal: 'موتور محلی (رایگان)',
    engineTabApi: 'کلید API آنلاین (به‌زودی)',
    tierTitle: 'پیشنهاد سطح مدل (قابل شخصی‌سازی)',
    recommendedBadge: 'پیشنهادی برای سیستم شما',
    hardwareLabel: 'سخت‌افزار شناسایی‌شده',
    webgpuYes: 'شتاب‌دهنده WebGPU فعال',
    webgpuNo: 'حالت CPU (WASM)',
    tiers: {
      'ultra-light': {
        name: 'فوق‌سبک (سیستم‌های ضعیف)',
        subtitle: 'Whisper Tiny + مترجم مرورگر + صدای سیستم (~95MB)',
        badge: 'سبک‌ترین',
      },
      balanced: {
        name: 'متعادل (پیشنهادی لپ‌تاپ)',
        subtitle: 'Whisper Base + NLLB-200 + صدای عصبی فارسی Piper (~750MB)',
        badge: 'متعادل',
      },
      'high-quality': {
        name: 'کیفیت بالا (GPU / اپل سیلیکون)',
        subtitle: 'Whisper Small + NLLB-200 + صدای عصبی Piper (~940MB)',
        badge: 'دقیق',
      },
      'max-quality': {
        name: 'حداکثر کیفیت (سیستم‌های قدرتمند)',
        subtitle: 'Whisper Large v3 Turbo + NLLB-200 + صدای Piper (~1.5GB)',
        badge: 'قوی‌ترین',
      },
    },
    audioControlsTitle: 'تنظیمات صدا و زیرنویس',
    enableDubbing: 'پخش صدای دوبله‌شده',
    enableSubtitles: 'نمایش زیرنویس شناور روی ویدیو',
    showSourceSubtitle: 'نمایش متن اصلی در کنار ترجمه',
    useYoutubeCaptions: 'استفاده از زیرنویس زنده یوتیوب (سریع‌تر وقتی CC روشن است)',
    originalVolume: 'صدای اصلی ویدیو (داکینگ)',
    dubVolume: 'بلندی صدای دوبله',
    dubRate: 'سرعت گفتار دوبله',
    modelsTitle: 'مدل‌های انتخاب‌شده و وضعیت دانلود',
    modelsSubtitle:
      'با انتخاب هر سطح یا تغییر منوهای زیر، هیچ فایلی خودکار دانلود نمی‌شود؛ ابتدا مدل‌ها را ببینید و هر زمان خواستید دکمه دانلود را بزنید.',
    stageAsr: '۱. تشخیص گفتار (ASR)',
    stageMt: '۲. ترجمه متن (MT)',
    stageTts: '۳. ساخت صدای دوبله (TTS)',
    modelCached: 'دانلود شده',
    modelBuiltIn: 'داخلی مرورگر (۰ MB)',
    modelNeedsDownload: 'نیاز به دانلود',
    modelDownloading: 'در حال دانلود',
    modelReadyLive: 'بارگذاری و آماده',
    modelError: 'خطا',
    deleteModelBtn: 'حذف',
    downloadConfirmPrefix: 'مدل‌های انتخاب‌شده هنوز دانلود نشده‌اند. حجم تقریبی دانلود از Hugging Face:',
    allModelsReadyNotice: 'همه مدل‌های انتخاب‌شده دانلود و در مرورگر ذخیره شده‌اند — آماده اجرا بدون دانلود مجدد.',
    preloadModels: 'دانلود مدل‌های انتخاب‌شده',
    downloadingModelsBtn: 'در حال دانلود مدل‌ها...',
    modelsReadyBtn: 'همه مدل‌ها آماده هستند ✓',
    storageLocationTitle: 'محل ذخیره و مدیریت حافظه مدل‌ها',
    storageLocationPath:
      'محل ذخیره: حافظه اختصاصی و امن این افزونه در مرورگر Brave/Chrome (Cache API: transformers-cache و OPFS: avadub-piper). می‌توانید هر مدل را از همین‌جا حذف کنید یا از brave://settings/content/all کل حافظه افزونه را پاک کنید.',
    storageUsedLabel: 'فضای اشغال‌شده روی دیسک',
    clearCache: 'حذف همه مدل‌های دانلودشده',
    cacheCleared: 'همه مدل‌های محلی از حافظه مرورگر پاک شدند.',
    modelDeleted: 'مدل انتخاب‌شده از حافظه مرورگر حذف شد.',
    statusLabels: {
      idle: 'آماده',
      starting: 'در حال آماده‌سازی...',
      downloading: 'در حال دانلود مدل‌ها...',
      listening: 'در حال گوش دادن به صدای تب...',
      processing: 'در حال ترجمه...',
      speaking: 'در حال پخش دوبله...',
      error: 'خطا رخ داد',
    },
    livePreviewTitle: 'آخرین جملات ترجمه‌شده',
    noTranscriptYet: 'هنوز گفتاری دریافت نشده است. ویدیویی پخش کنید و «شروع دوبله زنده» را بزنید.',
    apiComingSoonTitle: 'پشتیبانی از APIهای آنلاین (مرحله ۲)',
    apiComingSoonBody:
      'ساختار ارائه‌دهندگان (Provider Architecture) آماده شده است. در نسخه بعدی می‌توانید کلید شخصی خود را برای سرویس‌های زیر وارد کنید:',
    apiProvidersList: [
      'Google Gemini Live API (دوبله زنده صوت به صوت با تاخیر بسیار کم)',
      'ElevenLabs Streaming TTS (صداهای بسیار طبیعی فارسی و چندزبانه)',
      'OpenAI Realtime / Whisper / Custom OpenAI-Compatible Endpoints',
      'سرور محلی Ollama و Faster-Whisper برای سیستم‌های حرفه‌ای',
    ],
    errorNoActiveTab: 'هیچ تب فعالی پیدا نشد. ابتدا یک تب با ویدیو (مثل YouTube) باز کنید.',
    errorProtectedTab: 'امکان ضبط صدای صفحات سیستمی مرورگر (chrome:// یا brave://) وجود ندارد.',
    footerPrivacy: '۱۰۰٪ محلی و متن‌باز — بدون ارسال صدا به سرور خارجی',
  },
  en: {
    appName: 'AvaDub',
    tagline: 'Local-first real-time AI audio dubbing & subtitles',
    uiLangLabel: 'Menu Language',
    startDubbing: 'Start Live Dubbing',
    stopDubbing: 'Stop Dubbing',
    sourceLanguage: 'Video Language',
    targetLanguage: 'Translate To',
    langAuto: 'Auto-detect',
    langEn: 'English',
    langFa: 'Persian (فارسی)',
    swapLanguages: 'Swap languages',
    engineTabLocal: 'Local AI (Free)',
    engineTabApi: 'Online API Keys (Phase 2)',
    tierTitle: 'Model Presets (Customizable Below)',
    recommendedBadge: 'Recommended for your PC',
    hardwareLabel: 'Detected Hardware',
    webgpuYes: 'WebGPU Acceleration Ready',
    webgpuNo: 'CPU Mode (WASM)',
    tiers: {
      'ultra-light': {
        name: 'Ultra-Light (Low-End PC / CPU)',
        subtitle: 'Whisper Tiny + Browser Translator + OS Voice (~95MB)',
        badge: 'Lightest',
      },
      balanced: {
        name: 'Balanced (Standard Laptop)',
        subtitle: 'Whisper Base + NLLB-200 + Piper Neural Persian Voice (~750MB)',
        badge: 'Balanced',
      },
      'high-quality': {
        name: 'High Quality (GPU / Apple Silicon)',
        subtitle: 'Whisper Small + NLLB-200 + Piper Neural Voice (~940MB)',
        badge: 'Accurate',
      },
      'max-quality': {
        name: 'Max Quality (High-End GPU PC)',
        subtitle: 'Whisper Large v3 Turbo + NLLB-200 + Piper Voice (~1.5GB)',
        badge: 'Best',
      },
    },
    audioControlsTitle: 'Audio & Subtitle Controls',
    enableDubbing: 'Play Dubbed Voice',
    enableSubtitles: 'Show Floating Video Subtitles',
    showSourceSubtitle: 'Show Original Text Alongside Translation',
    useYoutubeCaptions: 'Use YouTube Live Captions when CC is on (faster, skips Whisper)',
    originalVolume: 'Original Video Volume (Ducking)',
    dubVolume: 'Dubbed Voice Volume',
    dubRate: 'Dub Speech Speed',
    modelsTitle: 'Selected Models & Download Status',
    modelsSubtitle:
      'Selecting a preset or changing models below never downloads automatically. Review or customize each model first, then click Download.',
    stageAsr: '1. Speech-to-Text (ASR)',
    stageMt: '2. Translation (MT)',
    stageTts: '3. Dubbing Voice (TTS)',
    modelCached: 'Downloaded',
    modelBuiltIn: 'Built-in (0 MB)',
    modelNeedsDownload: 'Not downloaded',
    modelDownloading: 'Downloading',
    modelReadyLive: 'Loaded & Ready',
    modelError: 'Error',
    deleteModelBtn: 'Delete',
    downloadConfirmPrefix: 'Selected models need to be downloaded once from Hugging Face. Estimated size:',
    allModelsReadyNotice: 'All selected models are already downloaded & cached locally — ready to run offline.',
    preloadModels: 'Download Selected Models',
    downloadingModelsBtn: 'Downloading models...',
    modelsReadyBtn: 'All Selected Models Ready ✓',
    storageLocationTitle: 'Where Models Are Saved & Disk Usage',
    storageLocationPath:
      'Saved inside Brave/Chrome sandboxed extension storage (Cache API: transformers-cache & OPFS: avadub-piper). Delete individual models above, clear all below, or manage via brave://settings/content/all.',
    storageUsedLabel: 'Disk space used by AvaDub',
    clearCache: 'Delete All Downloaded Models',
    cacheCleared: 'All downloaded local models have been removed.',
    modelDeleted: 'Model removed from local browser storage.',
    statusLabels: {
      idle: 'Ready',
      starting: 'Initializing...',
      downloading: 'Downloading models...',
      listening: 'Listening to tab audio...',
      processing: 'Translating...',
      speaking: 'Playing dubbed audio...',
      error: 'Error occurred',
    },
    livePreviewTitle: 'Recent Translations',
    noTranscriptYet: 'No speech captured yet. Play a video and click "Start Live Dubbing".',
    apiComingSoonTitle: 'Bring Your Own API Key (Phase 2)',
    apiComingSoonBody:
      'The pluggable provider interfaces are already built in. Phase 2 will unlock direct BYOK settings for:',
    apiProvidersList: [
      'Google Gemini Live API (ultra-low-latency native speech-to-speech)',
      'ElevenLabs Streaming TTS (studio-grade Persian & multilingual voices)',
      'OpenAI Realtime / Whisper / Custom OpenAI-Compatible endpoints',
      'Optional local Ollama & Faster-Whisper desktop bridge',
    ],
    errorNoActiveTab: 'No active tab found. Open a video tab (e.g. YouTube) first.',
    errorProtectedTab: 'Cannot capture audio from protected browser pages (chrome:// or brave://).',
    footerPrivacy: '100% Local & Open Source — No audio leaves your device',
  },
};

export function getTranslations(lang: UiLanguage): Translations {
  return I18N[lang] ?? I18N.en;
}

export function getDirection(lang: UiLanguage): 'rtl' | 'ltr' {
  return lang === 'fa' ? 'rtl' : 'ltr';
}
