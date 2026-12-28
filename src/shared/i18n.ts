import type {
  HardwareTierId,
  LanguageCode,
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
  openSettingsTab: string;
  settingsPageSubtitle: string;
  modeLabels: Record<OutputMode, string>;
  startDubbing: string;
  startWithDownload: string;
  stopDubbing: string;
  sourceLanguage: string;
  targetLanguage: string;
  langAuto: string;
  langEn: string;
  langFa: string;
  langNames: Record<LanguageCode, string>;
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
  autoGenderVoice: string;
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
  cancelDownloadBtn: string;
  retryDownloadBtn: string;
  downloadCancelled: string;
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
  providerAzure: string;
  providerGemini: string;
  providerOpenAi: string;
  providerElevenLabs: string;
  apiPresetsTitle: string;
  presetGeminiFree: string;
  presetGeminiFreeSub: string;
  presetGeminiFreeTag: string;
  presetHybridFree: string;
  presetHybridFreeSub: string;
  presetHybridFreeTag: string;
  presetProStudio: string;
  presetProStudioSub: string;
  presetProStudioTag: string;
  presetAllLocal: string;
  presetAllLocalSub: string;
  presetAllLocalTag: string;
  noLocalDownloadNeeded: string;
  geminiCardTitle: string;
  geminiKeyPlaceholder: string;
  geminiGetKeyLink: string;
  moreKeysTitle: string;
  azureKeyPlaceholder: string;
  azureGetKeyLink: string;
  openaiKeyPlaceholder: string;
  elevenlabsKeyPlaceholder: string;
  elevenlabsCustomVoicePlaceholder: string;
  apiBadgeActive: string;
  apiBadgeKeyNeeded: string;
  apiKeySavedBadge: string;
  apiUsageTitle: string;
  apiUsageIdle: string;
  apiUsageCooldown: string;
  apiUsageDailyLimit: string;
  apiUsageLimitNote: string;
  genderFemale: string;
  genderMale: string;
  monitorTitle: string;
  monitorHwLabel: string;
  monitorSpeedLabel: string;
  monitorApiLabel: string;
  monitorIdle: string;
  monitorLocalMode: string;
  appearanceTitle: string;
  uiFontFamilyLabel: string;
  uiFontSizeLabel: string;
  uiFontOptions: Record<'system' | 'vazirmatn' | 'tahoma' | 'inter' | 'mono', string>;
  uiFontSizeOptions: Record<'compact' | 'normal' | 'large', string>;
  glossaryTitle: string;
  glossaryHint: string;
  glossaryPlaceholder: string;
  glossaryCountSuffix: string;
  voiceProfilesLabel: string;
  femaleVoiceLabel: string;
  maleVoiceLabel: string;
  updateAvailablePrefix: string;
  updateDownloadBtn: string;
  updateNowPrefix: string;
  updateInstallHint: string;
  openExtensionsBtn: string;
  justUpdatedPrefix: string;
  releaseNotesLink: string;
  checkUpdatesBtn: string;
  checkingUpdatesBtn: string;
  upToDateNote: string;
  footerPrivacy: string;
  /** Texts of the toolbar popup and the session report. */
  quick: {
    settings: string;
    sourceLanguage: string;
    outputLabel: string;
    modes: Record<OutputMode, string>;
    start: string;
    startSubtitles: string;
    stop: string;
    dubVolume: string;
    originalVolume: string;
    ready: string;
    firstDownload: string;
    openVideoFirst: string;
    needsKey: string;
    otherTab: string;
    loading: string;
    downloading: string;
    checkingCaptions: string;
    noCaptions: string;
    preparing: string;
    paused: string;
    listening: string;
    running: string;
    startFromToolbar: string;
    saveSessions: string;
    sessionsHint: string;
    noSessions: string;
  };
}

export const I18N: Record<UiLanguage, Translations> = {
  fa: {
    appName: 'آواداب',
    tabLive: 'پخش زنده',
    tabModels: 'مدل‌ها',
    tabLogs: 'گزارش‌ها',
    openSettingsTab: 'باز کردن تنظیمات در تب کامل مرورگر',
    settingsPageSubtitle: 'تنظیمات کامل موتورها، کلیدهای API، صدا و حافظه',
    modeLabels: {
      subtitles: 'فقط زیرنویس',
      'dub-and-subtitles': 'دوبله + زیرنویس',
      'dub-only': 'فقط صدا',
    },
    startDubbing: 'شروع دوبله زنده',
    startWithDownload: 'دانلود و شروع',
    stopDubbing: 'توقف',
    sourceLanguage: 'زبان ویدیو',
    targetLanguage: 'ترجمه به',
    langAuto: 'تشخیص خودکار',
    langEn: 'انگلیسی',
    langFa: 'فارسی (ایران)',
    langNames: {
      auto: 'تشخیص خودکار',
      en: 'انگلیسی',
      de: 'آلمانی',
      fr: 'فرانسوی',
      es: 'اسپانیایی',
      ar: 'عربی',
      tr: 'ترکی',
      ru: 'روسی',
      zh: 'چینی',
      ja: 'ژاپنی',
      ko: 'کره‌ای',
      it: 'ایتالیایی',
      pt: 'پرتغالی',
      hi: 'هندی',
      fa: 'فارسی (ایران)',
      prs: 'فارسی دری (افغانستان)',
    },
    swapLanguages: 'جابه‌جایی زبان‌ها',
    webgpuShort: 'WebGPU',
    cpuShort: 'CPU',
    stepHear: 'شنیدن',
    stepText: 'متن',
    stepTranslate: 'ترجمه',
    stepVoice: 'صدا',
    stepSkipped: 'خاموش',
    heardLabel: 'شنیده شد',
    translatedLabel: 'فارسی',
    waitingSpeech: 'منتظر صدای گفتار ویدیو...',
    stepHeadlines: {
      idle: 'آماده شروع روی این تب',
      downloading: 'در حال دانلود مدل‌ها...',
      'loading-cache': 'بارگذاری مدل از حافظه به رم...',
      hearing: 'در حال گوش دادن به ویدیو...',
      transcribing: 'تبدیل گفتار به متن...',
      translating: 'در حال ترجمه به فارسی...',
      speaking: 'در حال پخش صدای فارسی...',
      error: 'خطایی رخ داد',
    },
    memoryStateLabels: {
      unloaded: 'آماده',
      downloading: 'دانلود...',
      'loading-cache': 'بارگذاری...',
      'warm-ram': 'در رم ⚡',
    },
    mixerTitle: 'تنظیمات همگام‌سازی و صدا',
    autoPauseVideo: 'توقف خودکار ویدیو تا آماده شدن مدل‌ها',
    smartSyncPause: 'مکث هوشمند ویدیو هنگام پخش دوبله',
    autoGenderVoice: 'تغییر خودکار صدای زن/مرد مطابق گوینده ویدیو',
    useYoutubeCaptions: 'آزمایشی: زیرنویس یوتیوب (CC)',
    showSourceSubtitle: 'نمایش متن اصلی کنار زیرنویس فارسی',
    originalVolume: 'صدای اصلی ویدیو',
    dubVolume: 'صدای دوبله',
    dubRate: 'سرعت گفتار',
    modelsSummaryReady: 'مدل‌ها آماده',
    modelsSummaryMissing: 'نیاز به دانلود',
    manageModelsLink: 'تنظیمات',
    presetLabel: 'کیفیت محلی',
    tierShort: {
      'ultra-light': 'سبک',
      balanced: 'متعادل',
      'high-quality': 'روان',
      'max-quality': 'حرفه‌ای',
    },
    tiers: {
      'ultra-light': {
        name: 'CPU سبک',
        subtitle: 'Whisper Tiny · NLLB-200 · صدای مانا (~1 GB)',
      },
      balanced: {
        name: 'متعادل',
        subtitle: 'Whisper Base · NLLB-200 · صدای مانا (~1.1 GB)',
      },
      'high-quality': {
        name: 'روان GPU (پیشنهادی)',
        subtitle: 'Whisper Small · Gemma 2 2B · صدای مانا (~1.7 GB)',
      },
      'max-quality': {
        name: 'حرفه‌ای GPU',
        subtitle: 'Whisper Large v3 · Gemma 2 2B · صدای مانا (~2.3 GB)',
      },
    },
    modelsHint: 'انتخاب مدل دانلود خودکار ندارد — هر زمان آماده بودید دکمه دانلود را بزنید.',
    stageAsr: 'گفتار (ASR)',
    stageMt: 'مترجم (MT)',
    stageTts: 'صدا (TTS)',
    modelCached: 'ذخیره',
    modelBuiltIn: 'داخلی · ۰ MB',
    modelNeedsDownload: 'نیاز به دانلود',
    modelDownloading: 'دانلود',
    modelLoadingCache: 'بارگذاری',
    modelReadyLive: 'در رم ⚡',
    modelError: 'خطا',
    deleteModelBtn: 'حذف',
    testVoiceBtn: '▶ تست',
    testingVoiceBtn: 'پخش...',
    exportSrtBtn: 'دانلود SRT',
    noSubtitlesToExport: 'هنوز زیرنویسی برای دانلود ثبت نشده است.',
    preloadModels: 'دانلود مدل‌های محلی',
    downloadingModelsBtn: 'در حال آماده‌سازی...',
    cancelDownloadBtn: 'توقف دانلود',
    retryDownloadBtn: '↻ تلاش مجدد',
    downloadCancelled: 'دانلود متوقف شد.',
    modelsReadyBtn: 'مدل‌های انتخاب‌شده آماده هستند ✓',
    storageTitle: 'حافظه محلی مرورگر',
    storageLocationPath: 'ذخیره امن داخل مرورگر (هر زمان قابل حذف)',
    clearCache: 'پاک‌سازی',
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
    reportGitHub: 'گزارش در GitHub',
    clearLogs: 'پاک کردن',
    errorNoActiveTab: 'تب ویدیوی فعالی پیدا نشد.',
    errorProtectedTab: 'صفحات سیستمی مرورگر قابل ضبط نیستند.',
    onboardingTitle: 'شروع سریع',
    onboardingBody: 'نصب مدل محلی یا کلید رایگان Gemini',
    onboardingCta: 'نصب سریع',
    demoBtn: '▶ تست ۳ث',
    demoRunningBtn: 'تست...',
    sourceModeSrt: 'زیرنویس SRT · بدون تاخیر',
    sourceModeLiveAudio: 'صدای زنده · لحظه‌ای',
    providerLocal: 'محلی',
    providerAzure: 'Azure ایرانی',
    providerGemini: 'Gemini',
    providerOpenAi: 'OpenAI',
    providerElevenLabs: 'ElevenLabs',
    apiPresetsTitle: 'پیشنهادهای آماده (۱ کلیک)',
    presetHybridFree: 'ترکیبی رایگان ★',
    presetHybridFreeSub: 'ترجمه Gemini + صدای محلی',
    presetHybridFreeTag: 'رایگان',
    presetAllLocal: '۱۰۰٪ آفلاین',
    presetAllLocalSub: 'بدون کلید · کاملاً خصوصی',
    presetAllLocalTag: 'محلی',
    presetGeminiFree: 'جمنای کامل',
    presetGeminiFreeSub: 'صدای Gemini (رایگان ۱۰ خط/روز)',
    presetGeminiFreeTag: 'پولی',
    presetProStudio: 'ElevenLabs',
    presetProStudioSub: 'صدای استودیویی · بدون سقف',
    presetProStudioTag: 'استودیو',
    noLocalDownloadNeeded: 'نیازی به دانلود مدل محلی نیست ✓',
    geminiCardTitle: 'کلیدهای API (فقط روی سیستم شما)',
    geminiKeyPlaceholder: 'کلید رایگان Gemini را اینجا بزنید (AIza...)',
    geminiGetKeyLink: 'دریافت رایگان ↗',
    moreKeysTitle: 'کلیدهای بیشتر (Azure ایرانی / OpenAI / ElevenLabs)',
    azureKeyPlaceholder: 'کلید رایگان Azure Speech (۵۰۰هزار کاراکتر/ماه)',
    azureGetKeyLink: 'رایگان ۵۰۰K ↗',
    openaiKeyPlaceholder: 'کلید OpenAI (sk-...)',
    elevenlabsKeyPlaceholder: 'کلید ElevenLabs',
    elevenlabsCustomVoicePlaceholder: 'شناسه صدای دلخواه ایرانی ElevenLabs (اختیاری)',
    apiBadgeActive: 'API · ۰ MB',
    apiBadgeKeyNeeded: 'نیاز به کلید',
    apiKeySavedBadge: 'کلید ذخیره شد ✓',
    apiUsageTitle: 'مصرف و سهمیه API',
    apiUsageIdle: 'هنوز درخواستی ارسال نشده',
    apiUsageCooldown: 'وقفه محدودیت سرعت',
    apiUsageDailyLimit: 'سقف روزانه پر شد — جابه‌جایی به صدای محلی',
    apiUsageLimitNote: 'نکته: صدای Gemini رایگان فقط ۱۰ خط در روز دارد؛ برای استفاده نامحدود «ترکیبی رایگان ★» را انتخاب کنید.',
    genderFemale: 'گوینده: زن',
    genderMale: 'گوینده: مرد',
    monitorTitle: 'مانیتور زنده سیستم و API',
    monitorHwLabel: 'سخت‌افزار / رم',
    monitorSpeedLabel: 'سرعت پردازش',
    monitorApiLabel: 'مصرف API',
    monitorIdle: 'آماده',
    monitorLocalMode: '۱۰۰٪ محلی',
    appearanceTitle: 'ظاهر، فونت و واژه‌نامه اختصاصی',
    uiFontFamilyLabel: 'فونت رابط کاربری',
    uiFontSizeLabel: 'اندازه فونت',
    uiFontOptions: {
      system: 'پیش‌فرض سیستم',
      vazirmatn: 'وزیرمتن (فارسی مدرن)',
      tahoma: 'تاهوما (کلاسیک)',
      inter: 'Inter (لاتین خوانا)',
      mono: 'Monospace (فنی)',
    },
    uiFontSizeOptions: {
      compact: 'فشرده',
      normal: 'معمولی',
      large: 'بزرگ',
    },
    glossaryTitle: 'واژه‌نامه و تلفظ اختصاصی',
    glossaryHint: 'هر خط یک عبارت: مثلاً Shopify = شاپیفای (برای حفظ نام برند و تلفظ دقیق)',
    glossaryPlaceholder: 'Shopify = شاپیفای\nClaude = کلود\nAvaDub = آواداب',
    glossaryCountSuffix: 'مورد',
    voiceProfilesLabel: 'پروفایل صدای زن / مرد (تشخیص خودکار)',
    femaleVoiceLabel: 'صدای زن',
    maleVoiceLabel: 'صدای مرد',
    updateAvailablePrefix: 'نسخه جدید آماده است:',
    updateDownloadBtn: 'دانلود ZIP ↗',
    updateNowPrefix: 'آپدیت به',
    updateInstallHint: 'فایل ZIP را استخراج و جایگزین پوشه آواداب کنید، سپس روی صفحه افزونه‌ها دکمه ↻ را بزنید.',
    openExtensionsBtn: 'صفحه افزونه‌ها ↗',
    justUpdatedPrefix: 'به‌روزرسانی انجام شد:',
    releaseNotesLink: 'تغییرات نسخه ↗',
    checkUpdatesBtn: 'بررسی آپدیت',
    checkingUpdatesBtn: 'در حال بررسی...',
    upToDateNote: 'به‌روز است ✓',
    footerPrivacy: 'محلی روی مرورگر یا کلید شخصی شما — بدون سرور واسطه',
    quick: {
      settings: 'تنظیمات',
      sourceLanguage: 'زبان ویدیو',
      outputLabel: 'نوع خروجی',
      modes: {
        'dub-and-subtitles': 'صدا و زیرنویس',
        'dub-only': 'فقط صدا',
        subtitles: 'فقط زیرنویس',
      },
      start: 'شروع دوبله',
      startSubtitles: 'شروع زیرنویس',
      stop: 'توقف',
      dubVolume: 'صدای دوبله',
      originalVolume: 'صدای اصلی ویدیو هنگام دوبله',
      ready: 'آماده است. ویدیو را باز کنید و شروع را بزنید.',
      firstDownload: 'بار اول حدود {size} مگابایت دانلود می‌شود. بعد از آن لازم نیست.',
      openVideoFirst: 'اول یک صفحه با ویدیو باز کنید.',
      needsKey: 'این حالت کلید API لازم دارد. آن را در تنظیمات وارد کنید.',
      otherTab: 'آواداب در یک تب دیگر روشن است.',
      loading: 'مدل‌ها آماده می‌شوند…',
      downloading: 'مدل‌ها دانلود می‌شوند… {percent}٪',
      checkingCaptions: 'زیرنویس ویدیو بررسی می‌شود…',
      noCaptions: 'این ویدیو زیرنویس ندارد. مدل شنیدن آماده می‌شود…',
      preparing: 'جمله‌های اول آماده می‌شوند…',
      paused: 'ویدیو متوقف است.',
      listening: 'به صدای ویدیو گوش می‌دهد…',
      running: 'آواداب روی این ویدیو روشن است.',
      startFromToolbar:
        'برای شروع، به تب ویدیو بروید و روی نماد آواداب در نوار مرورگر بزنید.',
      saveSessions: 'ذخیره گزارش جلسه‌ها',
      sessionsHint:
        'گزارش جلسه‌ها فقط روی همین رایانه است. در آن زمان‌ها، نام مدل‌ها و خطاها هست، نه عنوان ویدیو و نه متن آن.',
      noSessions: 'هنوز جلسه‌ای ثبت نشده است.',
    },
  },
  en: {
    appName: 'AvaDub',
    tabLive: 'Live',
    tabModels: 'Models',
    tabLogs: 'Logs',
    openSettingsTab: 'Open full settings in browser tab',
    settingsPageSubtitle: 'Full Engine, API Keys, Voice & Storage Settings',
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
    langAuto: 'Auto Detect',
    langEn: 'English',
    langFa: 'Persian (Iran)',
    langNames: {
      auto: 'Auto Detect',
      en: 'English',
      de: 'German',
      fr: 'French',
      es: 'Spanish',
      ar: 'Arabic',
      tr: 'Turkish',
      ru: 'Russian',
      zh: 'Chinese',
      ja: 'Japanese',
      ko: 'Korean',
      it: 'Italian',
      pt: 'Portuguese',
      hi: 'Hindi',
      fa: 'Persian (Iran)',
      prs: 'Persian (Dari)',
    },
    swapLanguages: 'Swap languages',
    webgpuShort: 'WebGPU',
    cpuShort: 'CPU',
    stepHear: 'Hear',
    stepText: 'Text',
    stepTranslate: 'Translate',
    stepVoice: 'Voice',
    stepSkipped: 'Off',
    heardLabel: 'Heard',
    translatedLabel: 'Persian',
    waitingSpeech: 'Waiting for speech from video...',
    stepHeadlines: {
      idle: 'Ready on this tab',
      downloading: 'Downloading local models...',
      'loading-cache': 'Loading saved models into RAM...',
      hearing: 'Listening to video audio...',
      transcribing: 'Converting speech to text...',
      translating: 'Translating into Persian...',
      speaking: 'Playing dubbed Persian voice...',
      error: 'Something went wrong',
    },
    memoryStateLabels: {
      unloaded: 'Standby',
      downloading: 'Downloading',
      'loading-cache': 'Loading...',
      'warm-ram': 'Warm ⚡',
    },
    mixerTitle: 'Sync & Audio Controls',
    autoPauseVideo: 'Auto-pause video while models load',
    smartSyncPause: 'Smart-pause video while dub speaks',
    autoGenderVoice: 'Auto-switch Male/Female voice to match speaker',
    useYoutubeCaptions: 'Experimental: YouTube English CC',
    showSourceSubtitle: 'Show original text alongside subtitle',
    originalVolume: 'Video volume',
    dubVolume: 'Dub volume',
    dubRate: 'Speech speed',
    modelsSummaryReady: 'Ready',
    modelsSummaryMissing: 'Needs download',
    manageModelsLink: 'Configure',
    presetLabel: 'Local Hardware Tier',
    tierShort: {
      'ultra-light': 'Fast CPU',
      balanced: 'Balanced',
      'high-quality': 'Fluent GPU',
      'max-quality': 'Pro GPU',
    },
    tiers: {
      'ultra-light': {
        name: 'Fast CPU',
        subtitle: 'Whisper Tiny · NLLB-200 · Mana Voice (~1 GB)',
      },
      balanced: {
        name: 'Balanced',
        subtitle: 'Whisper Base · NLLB-200 · Mana Voice (~1.1 GB)',
      },
      'high-quality': {
        name: 'Fluent GPU',
        subtitle: 'Whisper Small · Gemma 2 2B · Mana Voice (~1.7 GB)',
      },
      'max-quality': {
        name: 'Pro GPU',
        subtitle: 'Whisper Large v3 · Gemma 2 2B · Mana Voice (~2.3 GB)',
      },
    },
    modelsHint: 'Selecting a local model never auto-downloads — click Download when ready.',
    stageAsr: 'Speech (ASR)',
    stageMt: 'Translator (MT)',
    stageTts: 'Voice (TTS)',
    modelCached: 'Saved',
    modelBuiltIn: 'Built-in · 0 MB',
    modelNeedsDownload: 'Not downloaded',
    modelDownloading: 'Downloading',
    modelLoadingCache: 'Loading',
    modelReadyLive: 'Warm ⚡',
    modelError: 'Error',
    deleteModelBtn: 'Delete',
    testVoiceBtn: '▶ Test',
    testingVoiceBtn: 'Playing...',
    exportSrtBtn: 'Export SRT',
    noSubtitlesToExport: 'No subtitles recorded yet to export.',
    preloadModels: 'Download Local Models',
    downloadingModelsBtn: 'Preparing...',
    cancelDownloadBtn: 'Cancel',
    retryDownloadBtn: '↻ Retry',
    downloadCancelled: 'Download cancelled.',
    modelsReadyBtn: 'Selected Models Ready ✓',
    storageTitle: 'Browser Local Storage',
    storageLocationPath: 'Stored privately inside Brave/Chrome extension cache (delete anytime)',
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
    onboardingTitle: 'Quick Setup',
    onboardingBody: 'Install local models or add a free Gemini key',
    onboardingCta: 'Quick Install',
    demoBtn: '▶ 3s Demo',
    demoRunningBtn: 'Testing...',
    sourceModeSrt: 'SRT Transcript · 0s Lag',
    sourceModeLiveAudio: 'Live Audio · Real-Time',
    providerLocal: 'Local',
    providerAzure: 'Azure Iran',
    providerGemini: 'Gemini',
    providerOpenAi: 'OpenAI',
    providerElevenLabs: 'ElevenLabs',
    apiPresetsTitle: 'Quick Setup Presets',
    presetHybridFree: 'Hybrid Free ★',
    presetHybridFreeSub: 'Gemini Lite MT + Local voice',
    presetHybridFreeTag: 'Free',
    presetAllLocal: '100% Offline',
    presetAllLocalSub: 'Zero keys · Private in browser',
    presetAllLocalTag: 'Local',
    presetGeminiFree: 'Gemini Full',
    presetGeminiFreeSub: 'Gemini TTS (Free: 10 lines/day)',
    presetGeminiFreeTag: 'Paid',
    presetProStudio: 'ElevenLabs',
    presetProStudioSub: 'Studio dub · No Gemini cap',
    presetProStudioTag: 'Pro',
    noLocalDownloadNeeded: 'No local download needed ✓',
    geminiCardTitle: 'API Keys (Stored Locally Only)',
    geminiKeyPlaceholder: 'Paste free Gemini API key (AIza...)',
    geminiGetKeyLink: 'Get Free Key ↗',
    moreKeysTitle: 'More Keys (Azure Iranian / OpenAI / ElevenLabs)',
    azureKeyPlaceholder: 'Free Azure Speech key (500K chars/mo)',
    azureGetKeyLink: 'Free 500K ↗',
    openaiKeyPlaceholder: 'OpenAI API key (sk-...)',
    elevenlabsKeyPlaceholder: 'ElevenLabs API key',
    elevenlabsCustomVoicePlaceholder: 'Custom ElevenLabs Iranian Voice ID (optional)',
    apiBadgeActive: 'API · 0 MB',
    apiBadgeKeyNeeded: 'Key needed',
    apiKeySavedBadge: 'Key saved ✓',
    apiUsageTitle: 'API Usage & Quota',
    apiUsageIdle: 'No API calls yet',
    apiUsageCooldown: 'Rate-limit pause',
    apiUsageDailyLimit: 'Daily free cap hit — auto-switched to local voice',
    apiUsageLimitNote: 'Tip: Free Gemini TTS is capped at 10 lines/day by Google. Use "Hybrid Free ★" for unlimited dubbing.',
    genderFemale: 'Speaker: Female',
    genderMale: 'Speaker: Male',
    monitorTitle: 'Live Hardware & API Monitor',
    monitorHwLabel: 'Hardware / RAM',
    monitorSpeedLabel: 'Stage Speed',
    monitorApiLabel: 'API Usage',
    monitorIdle: 'Idle',
    monitorLocalMode: '100% Local',
    appearanceTitle: 'UI Font, Voice Profiles & Glossary',
    uiFontFamilyLabel: 'UI Font Family',
    uiFontSizeLabel: 'UI Font Size',
    uiFontOptions: {
      system: 'System Default',
      vazirmatn: 'Vazirmatn (Modern FA)',
      tahoma: 'Tahoma (Classic)',
      inter: 'Inter (Clean Sans)',
      mono: 'Monospace',
    },
    uiFontSizeOptions: {
      compact: 'Compact',
      normal: 'Normal',
      large: 'Large',
    },
    glossaryTitle: 'Custom Glossary & Pronunciation',
    glossaryHint: 'One per line: e.g. Shopify = شاپیفای (guides translation & TTS pronunciation)',
    glossaryPlaceholder: 'Shopify = شاپیفای\nClaude = کلود\nAvaDub = آواداب',
    glossaryCountSuffix: 'terms',
    voiceProfilesLabel: 'Speaker Gender Voice Profiles (Local)',
    femaleVoiceLabel: 'Female Voice',
    maleVoiceLabel: 'Male Voice',
    updateAvailablePrefix: 'New version available:',
    updateDownloadBtn: 'Download ZIP ↗',
    updateNowPrefix: 'Update to',
    updateInstallHint: 'Unzip over your AvaDub folder, then click Reload (↻) on the Extensions page.',
    openExtensionsBtn: 'Extensions ↗',
    justUpdatedPrefix: 'Updated successfully to',
    releaseNotesLink: "What's new ↗",
    checkUpdatesBtn: 'Check updates',
    checkingUpdatesBtn: 'Checking...',
    upToDateNote: 'Up to date ✓',
    footerPrivacy: 'Local in Browser or Your Own API Keys — Zero Middleman Server',
    quick: {
      settings: 'Settings',
      sourceLanguage: 'Video language',
      outputLabel: 'Output',
      modes: {
        'dub-and-subtitles': 'Voice + subtitles',
        'dub-only': 'Voice',
        subtitles: 'Subtitles',
      },
      start: 'Start dubbing',
      startSubtitles: 'Start subtitles',
      stop: 'Stop',
      dubVolume: 'Dub volume',
      originalVolume: 'Original sound during the dub',
      ready: 'Ready. Open a video and press Start.',
      firstDownload: 'The first start downloads about {size} MB. Later starts need no download.',
      openVideoFirst: 'Open a page with a video first.',
      needsKey: 'This setup needs an API key. Add it in the settings.',
      otherTab: 'AvaDub is running in another tab.',
      loading: 'Loading the models…',
      downloading: 'Downloading the models… {percent}%',
      checkingCaptions: 'Looking for the video captions…',
      noCaptions: 'This video has no captions. Loading the listening model…',
      preparing: 'Preparing the first lines…',
      paused: 'The video is paused.',
      listening: 'Listening to the video…',
      running: 'AvaDub is running on this video.',
      startFromToolbar:
        'To start, go to the tab with the video and click the AvaDub icon in the browser toolbar.',
      saveSessions: 'Save session report',
      sessionsHint:
        'The session report stays on this computer. It holds timings, model names and errors, but no video title and no text.',
      noSessions: 'No sessions recorded yet.',
    },
  },
};

export function getTranslations(lang: UiLanguage): Translations {
  return I18N[lang] ?? I18N.en;
}

export function getDirection(lang: UiLanguage): 'rtl' | 'ltr' {
  return lang === 'fa' ? 'rtl' : 'ltr';
}
