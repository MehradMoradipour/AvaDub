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
  originalVolume: string;
  dubVolume: string;
  dubRate: string;
  modelsTitle: string;
  stageAsr: string;
  stageMt: string;
  stageTts: string;
  preloadModels: string;
  clearCache: string;
  cacheCleared: string;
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
    tierTitle: 'سطح مدل هوش مصنوعی محلی',
    recommendedBadge: 'پیشنهادی برای سیستم شما',
    hardwareLabel: 'سخت‌افزار شناسایی‌شده',
    webgpuYes: 'شتاب‌دهنده WebGPU فعال',
    webgpuNo: 'حالت CPU (WASM)',
    tiers: {
      'ultra-light': {
        name: 'فوق‌سبک (سیستم‌های ضعیف)',
        subtitle: 'Whisper Tiny + مترجم سبک + صدای مرورگر (~180MB)',
        badge: 'سبک‌ترین',
      },
      balanced: {
        name: 'متعادل (پیشنهادی لپ‌تاپ)',
        subtitle: 'Whisper Base + NLLB-200 + صدای عصبی فارسی Piper (~650MB)',
        badge: 'متعادل',
      },
      'high-quality': {
        name: 'کیفیت بالا (GPU / مک اپل سیلیکون)',
        subtitle: 'Whisper Small + NLLB-200 روی WebGPU + صدای Piper (~1.1GB)',
        badge: 'دقیق',
      },
      'max-quality': {
        name: 'حداکثر کیفیت (سیستم‌های قدرتمند)',
        subtitle: 'Whisper Large v3 Turbo + NLLB-200 fp16 + صدای Piper (~1.8GB)',
        badge: 'قوی‌ترین',
      },
    },
    audioControlsTitle: 'تنظیمات صدا و زیرنویس',
    enableDubbing: 'پخش صدای دوبله‌شده',
    enableSubtitles: 'نمایش زیرنویس شناور روی ویدیو',
    showSourceSubtitle: 'نمایش متن اصلی در کنار ترجمه',
    originalVolume: 'صدای اصلی ویدیو (داکینگ)',
    dubVolume: 'بلندی صدای دوبله',
    dubRate: 'سرعت گفتار دوبله',
    modelsTitle: 'وضعیت مدل‌های محلی (ذخیره در مرورگر)',
    stageAsr: 'تشخیص گفتار (ASR)',
    stageMt: 'ترجمه (MT)',
    stageTts: 'ساخت صدا (TTS)',
    preloadModels: 'دانلود و آماده‌سازی مدل این سطح',
    clearCache: 'پاک‌سازی حافظه مدل‌ها',
    cacheCleared: 'حافظه مدل‌های محلی پاک شد.',
    statusLabels: {
      idle: 'آماده',
      starting: 'در حال آماده‌سازی...',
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
    errorProtectedTab: 'امکان ضبط صدای صفحات سیستمی مرورگر (chrome://) وجود ندارد.',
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
    tierTitle: 'Local AI Model Tier',
    recommendedBadge: 'Recommended for your PC',
    hardwareLabel: 'Detected Hardware',
    webgpuYes: 'WebGPU Acceleration Ready',
    webgpuNo: 'CPU Mode (WASM)',
    tiers: {
      'ultra-light': {
        name: 'Ultra-Light (Low-End PC / CPU)',
        subtitle: 'Whisper Tiny + Light Translator + OS Voice (~180MB)',
        badge: 'Lightest',
      },
      balanced: {
        name: 'Balanced (Standard Laptop)',
        subtitle: 'Whisper Base + NLLB-200 + Piper Neural Persian Voice (~650MB)',
        badge: 'Balanced',
      },
      'high-quality': {
        name: 'High Quality (GPU / Apple Silicon)',
        subtitle: 'Whisper Small + NLLB-200 on WebGPU + Piper Voice (~1.1GB)',
        badge: 'Accurate',
      },
      'max-quality': {
        name: 'Max Quality (High-End GPU PC)',
        subtitle: 'Whisper Large v3 Turbo + NLLB-200 fp16 + Piper Voice (~1.8GB)',
        badge: 'Best',
      },
    },
    audioControlsTitle: 'Audio & Subtitle Controls',
    enableDubbing: 'Play Dubbed Voice',
    enableSubtitles: 'Show Floating Video Subtitles',
    showSourceSubtitle: 'Show Original Text Alongside Translation',
    originalVolume: 'Original Video Volume (Ducking)',
    dubVolume: 'Dubbed Voice Volume',
    dubRate: 'Dub Speech Speed',
    modelsTitle: 'Local Models Status (Cached in Browser)',
    stageAsr: 'Speech-to-Text (ASR)',
    stageMt: 'Translation (MT)',
    stageTts: 'Text-to-Speech (TTS)',
    preloadModels: 'Download & Prepare Tier Models',
    clearCache: 'Clear Cached Models',
    cacheCleared: 'Local model cache cleared.',
    statusLabels: {
      idle: 'Ready',
      starting: 'Initializing...',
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
    errorProtectedTab: 'Cannot capture audio from protected browser pages (chrome://).',
    footerPrivacy: '100% Local & Open Source — No audio leaves your device',
  },
};

export function getTranslations(lang: UiLanguage): Translations {
  return I18N[lang] ?? I18N.en;
}

export function getDirection(lang: UiLanguage): 'rtl' | 'ltr' {
  return lang === 'fa' ? 'rtl' : 'ltr';
}
