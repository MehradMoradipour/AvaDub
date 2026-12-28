const RELEASES_API = 'https://api.github.com/repos/MehradMoradipour/AvaDub/releases/latest';
const RELEASES_URL = 'https://github.com/MehradMoradipour/AvaDub/releases/latest';

let latestVersion = 'v0.3.0';
let latestZipUrl = RELEASES_URL;

const COPY = {
  en: {
    dir: 'ltr',
    title: 'AvaDub — Free Local Real-Time Video Dubbing & Persian Subtitles',
    navFeatures: 'Features',
    navPresets: 'Presets',
    navInstall: 'Install',
    navRoadmap: 'Roadmap',
    navGithub: 'GitHub',
    badgePrefix: 'Open Source · Chrome & Brave ·',
    heroTitle: 'Watch Any Video in Natural Iranian Persian — 100% Free & Local in Your Browser',
    heroLead:
      'AvaDub translates and dubs videos in real time using browser-native WebGPU/WASM AI (Whisper, Moonshine, Qwen, Gemma, Mana Iranian Voices) with optional per-stage BYOK Cloud APIs.',
    ctaDownload: 'Download Latest ZIP',
    ctaGithub: 'Star on GitHub',
    p1Title: '1. Hear',
    p1Body: 'YouTube 45s SRT Look-Ahead (0s lag) or Silero Neural VAD v5 + live tab audio on any site.',
    p2Title: '2. Transcribe',
    p2Body: '12 local ONNX models (Moonshine, Distil-Whisper, Whisper v3 Turbo) across 16 input languages.',
    p3Title: '3. Translate',
    p3Body: '18 WebGPU LLMs (Qwen 3.5/3/2.5, Gemma 4/3/2, Llama 3.2), NLLB-200, or batched Gemini / OpenAI.',
    p4Title: '4. Speak',
    p4Body: '10 Iranian Piper voices + Neural Persian Ezafe ONNX, or Azure Iranian Neural (Dilara / Farid).',
    m1Val: '100%', m1Lbl: 'Browser-Native Local AI',
    m2Val: '16 → 3', m2Lbl: 'Input Langs → IR Persian / Dari / EN',
    m3Val: '40+', m3Lbl: 'Local ASR, LLM & Voice Models',
    m4Val: '$0', m4Lbl: 'Free & Open Source (MIT)',
    featTitle: 'Built for Real-World Persian Video Dubbing',
    featSub: 'No desktop companion app required. Zero middleman servers. Full control over speed, quality, and privacy.',
    f1Title: 'True Iranian Persian vs. Afghan Dari',
    f1Body: 'Explicitly separates Iranian Persian (fa-IR, Tehran colloquial) from Afghan Dari (fa-AF), powered by a 40 MB Neural Persian Ezafe ONNX model and dialect phonology.',
    f2Title: 'Zero-Lag SRT Look-Ahead + Live Audio',
    f2Body: 'Pre-buffers upcoming YouTube sentences ahead of the playhead (desktop & mobile) with smart auto-pause sync — or switches to real-time Silero VAD on any website.',
    f3Title: 'Mix-and-Match Local + BYOK APIs',
    f3Body: 'Combine local models with Microsoft Azure Iranian Neural (500K chars/mo free), Google Gemini (5× batched + 429 auto-fallback), OpenAI, or ElevenLabs custom voices.',
    f4Title: 'Custom Glossary & Auto Speaker Gender',
    f4Body: 'Add your own brand/pronunciation dictionary (Term = Pronunciation), customize Male/Female voice profiles, and let AvaDub switch speaker voices automatically in <1 ms.',
    f5Title: 'UI Typography & Live System Monitor',
    f5Body: 'Pick your preferred font family and size (Compact / Normal / Large), monitor live RAM/WebGPU/stage latency and API usage, and open a full-tab Settings Studio.',
    f6Title: 'Lightweight, Private & Cross-OS',
    f6Body: 'Zero background timers on idle tabs, zero idle popup polling, cached 18 MB Piper WASM, built-in GitHub Release update alerts, and tested on macOS, Windows & Linux.',
    presetsTitle: '4 Honest 1-Click Setup Presets',
    presetsSub: 'Pick the balance of privacy, speed, and voice realism that fits your computer.',
    thPreset: 'Preset',
    thEngines: 'Engines Used',
    thBestFor: 'Best For',
    pr1Name: 'Hybrid Free ★',
    pr1Eng: 'Local Whisper Base + Gemini 2.5 Flash-Lite (5× batched) + Local Mana Voice',
    pr1Best: 'Best free Persian quality & unlimited dubbing (avoids 10/day Gemini TTS cap)',
    pr2Name: '100% Offline',
    pr2Eng: 'Auto-picks best local WebGPU / CPU tier (Zero API keys)',
    pr2Best: 'Complete privacy inside your browser with zero rate limits',
    pr3Name: 'Gemini Full',
    pr3Eng: 'Gemini ASR + Gemini MT + Gemini TTS',
    pr3Best: 'Zero local downloads, studio Iranian/Dari voice (paid billing recommended)',
    pr4Name: 'ElevenLabs Studio',
    pr4Eng: 'Smart MT (Gemini / OpenAI / Local) + ElevenLabs Voice / Custom ID',
    pr4Best: 'Studio dubbing with custom Iranian voice clones',
    installTitle: 'Install in Chrome or Brave in 30 Seconds',
    installSub: 'Every GitHub Release ZIP is automatically built and verified across macOS, Windows, and Linux.',
    s1Title: '1. Download Latest Release',
    s1Body: 'Click Download Latest ZIP above to grab the latest verified avadub-chrome-v*.zip package and unzip it.',
    s2Title: '2. Open Extensions Page',
    s2Body: 'Visit chrome://extensions or brave://extensions and turn on Developer mode in the top-right corner.',
    s3Title: '3. Load Unpacked & Watch',
    s3Body: 'Click Load unpacked, select the unzipped folder, open any YouTube video, and press Start Live!',
    roadTitle: 'Versioned Roadmap',
    roadSub: 'Transparent public milestones from v0.3.0 to v1.0.0 — tracked live on GitHub.',
    r1Badge: 'Current',
    r1Body: 'UI font family & size settings, live Hardware/API monitor, custom glossary & pronunciation dictionary, multi-speaker voice profiles, and automated 3-OS GitHub Releases.',
    r2Badge: 'Next',
    r2Body: 'In-browser Pocket-TTS Farsi v2 ONNX (built-in neural G2P + Flow Matching, zero espeak-ng dependency).',
    r3Badge: 'Planned',
    r3Body: 'True bidirectional WebSocket streaming (Gemini Live & OpenAI Realtime) + Two-Way Live Meeting Mode (Mic + Tab).',
    r4Badge: 'Planned',
    r4Body: 'Rust WebAssembly audio DSP, WSOLA pitch-preserving time-stretch, native Iranian G2P, and per-OS hardware tuning.',
    r5Badge: 'Planned',
    r5Body: 'Optional zero-Python Rust local companion engine (Metal / CUDA / Vulkan) + expanded target dubbing languages.',
    r6Badge: 'Goal',
    r6Body: 'Custom fine-tuned Iranian Persian ASR/MT/TTS models + Chrome Web Store launch with silent auto-updates.',
    footerLeft: 'AvaDub is free, open-source software (MIT License). Third-party runtimes & models follow their respective licenses (see THIRD_PARTY_LICENSES.md).',
    footerReadmeEn: 'English README',
    footerReadmeFa: 'راهنمای فارسی',
    footerReleases: 'Releases',
    footerLicenses: 'Licenses',
  },
  fa: {
    dir: 'rtl',
    title: 'آواداب (AvaDub) — دوبله هم‌زمان و زیرنویس فارسی رایگان داخل مرورگر',
    navFeatures: 'امکانات',
    navPresets: 'پیش‌تنظیم‌ها',
    navInstall: 'نصب سریع',
    navRoadmap: 'نقشه راه',
    navGithub: 'گیت‌هاب',
    badgePrefix: 'متن‌باز و رایگان · کروم و بریو ·',
    heroTitle: 'هر ویدیویی را با فارسی طبیعی ایران ببینید — ۱۰۰٪ رایگان و داخل مرورگر',
    heroLead:
      'آواداب ویدیوها را به‌صورت هم‌زمان با هوش مصنوعی محلی مرورگر (Whisper، Moonshine، Qwen، Gemma و صداهای ایرانی مانا) ترجمه و دوبله می‌کند — همراه با امکان اختیاری اتصال API شخصی.',
    ctaDownload: 'دانلود آخرین نسخه (ZIP)',
    ctaGithub: 'مشاهده در گیت‌هاب',
    p1Title: '۱. شنیدن',
    p1Body: 'پیش‌خوانی ۴۵ ثانیه‌ای زیرنویس یوتیوب (بدون تاخیر) یا تشخیص گفتار عصبی Silero VAD روی هر سایت.',
    p2Title: '۲. تبدیل به متن',
    p2Body: '۱۲ مدل محلی ONNX شامل Moonshine، Distil-Whisper و Whisper v3 Turbo برای ۱۶ زبان ورودی.',
    p3Title: '۳. ترجمه روان',
    p3Body: '۱۸ مدل WebGPU (خانواده‌های Qwen 3.5/3/2.5، Gemma 4/3/2 و Llama 3.2)، NLLB یا Gemini دسته‌ای.',
    p4Title: '۴. دوبله صوتی',
    p4Body: '۱۰ صدای ایرانی Piper به‌همراه کسره اضافه عصبی فارسی یا صدای بومی Azure (دلارا و فرید).',
    m1Val: '۱۰۰٪', m1Lbl: 'اجرای محلی داخل مرورگر',
    m2Val: '۱۶ ← ۳', m2Lbl: 'زبان ورودی به فارسی ایران / دری / انگلیسی',
    m3Val: '+۴۰', m3Lbl: 'مدل محلی ASR، مترجم و صدا',
    m4Val: 'رایگان', m4Lbl: 'متن‌باز تحت مجوز MIT',
    featTitle: 'ساخته‌شده برای دوبله واقعی و طبیعی فارسی ایران',
    featSub: 'بدون نیاز به نصب برنامه جانبی روی سیستم. بدون سرور واسط. کنترل کامل روی سرعت، کیفیت و حریم خصوصی.',
    f1Title: 'تفکیک کامل فارسی ایران از دری',
    f1Body: 'لهجه محاوره‌ای تهران (fa-IR) و فارسی دری (fa-AF) کاملاً جدا شده‌اند؛ همراه با مدل عصبی ۴۰ مگابایتی کسره اضافه فارسی و قواعد تلفظ مصوت‌ها.',
    f2Title: 'پیش‌خوانی بدون تاخیر + صدای زنده',
    f2Body: 'جملات بعدی ویدیوهای یوتیوب (دسکتاپ و موبایل) را پیشاپیش آماده می‌کند و ویدیو را هوشمندانه همگام نگه می‌دارد؛ روی سایر سایت‌ها نیز با Silero VAD زنده کار می‌کند.',
    f3Title: 'ترکیب آزاد مدل محلی و API شخصی',
    f3Body: 'برای هر مرحله جداگانه بین مدل محلی، Azure ایرانی (۵۰۰ هزار کاراکتر رایگان ماهانه)، Gemini (دسته‌ای ۵تایی + محافظ 429)، OpenAI یا ElevenLabs انتخاب کنید.',
    f4Title: 'واژه‌نامه اختصاصی و تشخیص جنسیت گوینده',
    f4Body: 'عبارات و تلفظ دلخواه خود را وارد کنید (عبارت = تلفظ)، صدای زن و مرد دلخواه را انتخاب کنید تا آواداب در کمتر از ۱ میلی‌ثانیه صدای گوینده را خودکار عوض کند.',
    f5Title: 'تنظیمات فونت و مانیتور زنده سخت‌افزار',
    f5Body: 'فونت و اندازه متن رابط کاربری را انتخاب کنید، مصرف لحظه‌ای رم/WebGPU/سرعت و API را ببینید و پنل تنظیمات را در یک تب مستقل باز کنید.',
    f6Title: 'سبک، خصوصی و چندسکویی',
    f6Body: 'صفر مصرف CPU در تب‌های دیگر مرورگر، کش دائمی فونمایزر Piper در رم، هشدار آپدیت خودکار از GitHub Releases و تست خودکار روی macOS، Windows و Linux.',
    presetsTitle: '۴ پیش‌تنظیم آماده و شفاف (۱ کلیک)',
    presetsSub: 'بسته به سخت‌افزار و نیازتان بهترین ترکیب رایگان، آفلاین یا استودیویی را انتخاب کنید.',
    thPreset: 'پیش‌تنظیم',
    thEngines: 'موتورهای فعال',
    thBestFor: 'مناسب برای',
    pr1Name: 'ترکیبی رایگان ★',
    pr1Eng: 'Whisper Base محلی + Gemini 2.5 Flash-Lite (دسته‌ای ۵تایی) + صدای محلی مانا',
    pr1Best: 'بهترین کیفیت رایگان و دوبله نامحدود (بدون محدودیت ۱۰ خط روزانه Gemini TTS)',
    pr2Name: '۱۰۰٪ آفلاین',
    pr2Eng: 'انتخاب خودکار بهترین مدل‌های محلی WebGPU / CPU (بدون کلید API)',
    pr2Best: 'حریم خصوصی کامل داخل مرورگر بدون هیچ محدودیت نرخ',
    pr3Name: 'جمنای کامل',
    pr3Eng: 'Gemini ASR + Gemini MT + Gemini TTS',
    pr3Best: 'بدون دانلود مدل محلی، صدای استودیویی ایرانی/دری (مناسب اکانت پولی)',
    pr4Name: 'استودیویی ElevenLabs',
    pr4Eng: 'مترجم هوشمند (Gemini / OpenAI / محلی) + صدای ElevenLabs یا Voice ID دلخواه',
    pr4Best: 'دوبله استودیویی با صداهای کلون‌شده ایرانی',
    installTitle: 'نصب در کروم یا بریو در ۳۰ ثانیه',
    installSub: 'تمام بسته‌های ZIP در GitHub Releases تنها پس از قبولی تست‌های macOS، Windows و Linux منتشر می‌شوند.',
    s1Title: '۱. دانلود آخرین نسخه',
    s1Body: 'روی دکمه «دانلود آخرین نسخه (ZIP)» در بالا بزنید، فایل avadub-chrome-v*.zip را دریافت و از حالت فشرده خارج کنید.',
    s2Title: '۲. باز کردن صفحه افزونه‌ها',
    s2Body: 'آدرس chrome://extensions یا brave://extensions را باز کنید و گزینه Developer mode را فعال کنید.',
    s3Title: '۳. بارگذاری و شروع دوبله',
    s3Body: 'روی Load unpacked بزنید، پوشه استخراج‌شده را انتخاب کنید، ویدیویی باز کنید و دکمه «شروع دوبله زنده» را بزنید!',
    roadTitle: 'نقشه راه نسخه‌بندی‌شده',
    roadSub: 'مسیر شفاف و مرحله‌به‌مرحله از v0.3.0 تا v1.0.0 روی گیت‌هاب.',
    r1Badge: 'فعلی',
    r1Body: 'تنظیمات فونت و اندازه متن رابط کاربری، مانیتور زنده سخت‌افزار و API، واژه‌نامه و تلفظ اختصاصی، پروفایل صدای زن/مرد و انتشار خودکار ۳ سیستم‌عامله.',
    r2Badge: 'بعدی',
    r2Body: 'مدل Pocket-TTS Farsi v2 ONNX داخل مرورگر (با G2P عصبی داخلی و بدون نیاز به espeak-ng).',
    r3Badge: 'برنامه‌ریزی‌شده',
    r3Body: 'استریمینگ دوطرفه واقعی با WebSocket (Gemini Live و OpenAI Realtime) + حالت مکالمه دوطرفه زنده (میکروفون + تب).',
    r4Badge: 'برنامه‌ریزی‌شده',
    r4Body: 'هسته پردازش صدای Rust WebAssembly، تغییر سرعت بدون تغییر لحن (WSOLA)، G2P بومی ایرانی و بهینه‌سازی هر سیستم‌عامل.',
    r5Badge: 'برنامه‌ریزی‌شده',
    r5Body: 'موتور محلی اختیاری و بدون پایتون با Rust (Metal / CUDA / Vulkan) + پشتیبانی از زبان‌های دوبله خروجی بیشتر.',
    r6Badge: 'هدف نهایی',
    r6Body: 'مدل‌های اختصاصی آموزش‌دیده فارسی ایران (ASR/MT/TTS) + انتشار رسمی در Chrome Web Store با آپدیت خودکار.',
    footerLeft: 'آواداب یک نرم‌افزار رایگان و متن‌باز تحت مجوز MIT است. کتابخانه‌ها و مدل‌های شخص ثالث تابع مجوز اختصاصی خود هستند (فایل THIRD_PARTY_LICENSES.md).',
    footerReadmeEn: 'English README',
    footerReadmeFa: 'راهنمای فارسی',
    footerReleases: 'انتشارها (Releases)',
    footerLicenses: 'مجوزها',
  },
};

let currentLang = (navigator.language || '').toLowerCase().startsWith('fa') ? 'fa' : 'en';

function applyLang(lang) {
  currentLang = lang === 'fa' ? 'fa' : 'en';
  const t = COPY[currentLang];
  document.documentElement.lang = currentLang;
  document.documentElement.dir = t.dir;
  document.title = t.title;

  for (const el of document.querySelectorAll('[data-i18n]')) {
    const key = el.getAttribute('data-i18n');
    if (key && t[key]) el.textContent = t[key];
  }

  const badgeEl = document.getElementById('hero-badge-text');
  if (badgeEl) badgeEl.textContent = `${t.badgePrefix} ${latestVersion}`;

  const dlBtn = document.getElementById('btn-download-zip');
  if (dlBtn) {
    dlBtn.textContent = `${t.ctaDownload} (${latestVersion})`;
    dlBtn.href = latestZipUrl;
  }

  document.getElementById('btn-lang-en')?.classList.toggle('active', currentLang === 'en');
  document.getElementById('btn-lang-fa')?.classList.toggle('active', currentLang === 'fa');
}

async function syncLatestRelease() {
  try {
    const res = await fetch(RELEASES_API, {
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (!res.ok) return;
    const data = await res.json();
    if (data?.tag_name) latestVersion = data.tag_name;
    const zip = (data?.assets || []).find(
      (a) => typeof a.name === 'string' && a.name.endsWith('.zip') && a.browser_download_url
    );
    latestZipUrl = zip?.browser_download_url || data?.html_url || RELEASES_URL;
    applyLang(currentLang);
  } catch {
    // Offline or rate-limited fallback keeps static v0.3.0 & Releases link
  }
}

document.getElementById('btn-lang-en')?.addEventListener('click', () => applyLang('en'));
document.getElementById('btn-lang-fa')?.addEventListener('click', () => applyLang('fa'));

applyLang(currentLang);
void syncLatestRelease();
