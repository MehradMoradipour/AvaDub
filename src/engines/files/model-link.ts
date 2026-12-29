import type { ModelRecord } from '@mlc-ai/web-llm';
import type { CustomModel } from '../../shared/models/model-option';
import type { UiLanguage } from '../../shared/settings';

const HUB = 'https://huggingface.co';

type Text = Record<UiLanguage, string>;
export type ModelLinkResult = { ok: true; model: CustomModel } | { ok: false; reason: Text };

interface HubFile {
  rfilename: string;
  size?: number;
}

interface HubModel {
  id: string;
  gated?: boolean | string;
  config?: { model_type?: string };
  siblings: HubFile[];
}

const REASONS = {
  notALink: {
    en: 'This is not a link to a model on Hugging Face.',
    fa: 'این پیوند یک مدل در Hugging Face نیست.',
  },
  notFound: {
    en: 'Hugging Face does not know this model, or it is private.',
    fa: 'این مدل در Hugging Face پیدا نشد یا خصوصی است.',
  },
  busy: {
    en: 'Hugging Face does not answer right now. Please try again in a few minutes.',
    fa: 'Hugging Face الان پاسخ نمی‌دهد. چند دقیقه دیگر دوباره امتحان کنید.',
  },
  gated: {
    en: 'This model asks for a sign-in at Hugging Face, so AvaDub cannot download it.',
    fa: 'این مدل ورود به Hugging Face می‌خواهد، پس آواداب نمی‌تواند دانلودش کند.',
  },
  gguf: {
    en: 'GGUF files do not run in a browser. Look for the same model with MLC in its name.',
    fa: 'فایل‌های GGUF در مرورگر اجرا نمی‌شوند. همان مدل را با MLC در نامش پیدا کنید.',
  },
  chooseVoice: {
    en: 'This page holds several voices. Open one .onnx file there and copy its link.',
    fa: 'این صفحه چند صدا دارد. یکی از فایل‌های onnx. را باز کنید و پیوندش را کپی کنید.',
  },
  voiceLanguage: {
    en: 'This voice speaks neither Persian nor English.',
    fa: 'این صدا نه فارسی حرف می‌زند و نه انگلیسی.',
  },
  noEngine: {
    en: 'The browser engine cannot run this language model. Models from the mlc-ai page work.',
    fa: 'موتور مرورگر این مدل زبانی را اجرا نمی‌کند. مدل‌های صفحه mlc-ai کار می‌کنند.',
  },
  format: {
    en: 'AvaDub cannot run this format. See the guide for the formats that work.',
    fa: 'آواداب این قالب را اجرا نمی‌کند. قالب‌های قابل استفاده در راهنما آمده‌اند.',
  },
} as const satisfies Record<string, Text>;

const refuse = (reason: keyof typeof REASONS): ModelLinkResult => ({
  ok: false,
  reason: REASONS[reason],
});

/** Reads "owner/name" and, for a link to one file, its path. */
export function parseModelLink(link: string): { repo: string; file: string | null } | null {
  const path = link
    .trim()
    .replace(/^https?:\/\/(www\.)?(huggingface\.co|hf\.co)\//, '')
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '');
  const match = path.match(/^([\w.-]+\/[\w.-]+)(?:\/(?:blob|resolve|tree)\/[^/]+(?:\/(.+))?)?$/);
  if (!match || /^(datasets|spaces|docs)\//.test(path)) return null;
  return { repo: match[1], file: match[2] ?? null };
}

const toMB = (bytes: number) => Math.max(1, Math.round(bytes / 1e6));

function findVoice(hub: HubModel, file: string | null): CustomModel | keyof typeof REASONS | null {
  const names = new Set(hub.siblings.map(({ rfilename }) => rfilename));
  const voices = hub.siblings.filter(
    ({ rfilename }) => rfilename.endsWith('.onnx') && names.has(`${rfilename}.json`)
  );
  const chosen = file?.replace(/\.json$/, '');
  const matching = chosen ? voices.filter(({ rfilename }) => rfilename.startsWith(chosen)) : voices;
  if (matching.length === 0) return null;
  if (matching.length > 1) return 'chooseVoice';
  const [voice] = matching;
  const name = voice.rfilename.split('/').at(-1)?.replace(/\.onnx$/, '') ?? hub.id;
  return {
    id: `own-${hub.id.replace('/', '-')}-${name}`,
    stage: 'tts',
    nameEn: name,
    nameFa: name,
    approxMB: toMB(voice.size ?? 0),
    store: 'opfs',
    sourceLabel: `Hugging Face (${hub.id})`,
    url: `${HUB}/${hub.id}/resolve/main/${voice.rfilename}`,
  };
}

/** The small settings file of a voice names its language and its alphabet of sounds. */
async function readVoiceLanguage(url: string): Promise<'fa' | 'en' | keyof typeof REASONS> {
  const response = await fetch(`${url}.json`);
  if (!response.ok) return 'format';
  const config = (await response.json()) as {
    phoneme_type?: string;
    espeak?: { voice?: string };
  };
  if ((config.phoneme_type ?? 'espeak') !== 'espeak' || !config.espeak?.voice) return 'format';
  const language = config.espeak.voice.slice(0, 2);
  return language === 'fa' || language === 'en' ? language : 'voiceLanguage';
}

/** Speech recognition and NLLB-like translators in the ONNX format of Transformers.js. */
function findOnnxModel(hub: HubModel): CustomModel | null {
  const size = (pattern: RegExp) =>
    hub.siblings.find(({ rfilename }) => pattern.test(rfilename))?.size ?? 0;
  const encoder = size(/^onnx\/encoder_model_quantized\.onnx$/);
  const decoder = size(/^onnx\/decoder_model_merged_quantized\.onnx$/);
  const type = hub.config?.model_type ?? '';
  const isTranslator = type === 'm2m_100';
  if (!encoder || !decoder || !(isTranslator || ['whisper', 'moonshine'].includes(type))) {
    return null;
  }
  const name = hub.id.split('/')[1];
  return {
    id: hub.id,
    stage: isTranslator ? 'mt' : 'asr',
    nameEn: name,
    nameFa: name,
    approxMB: toMB(encoder + decoder),
    store: 'cache-api',
    sourceLabel: `Hugging Face (${hub.id})`,
    preferredDevice: 'wasm',
    dtype: 'q8',
    lang: 'multi',
    ...(isTranslator && { mtKind: 'nllb' as const }),
  };
}

/** A language model in the MLC format. It runs when WebLLM has an engine for its family. */
export function findLanguageModel(
  hub: HubModel,
  engines: Array<Pick<ModelRecord, 'model_id' | 'model' | 'model_lib'>>
): CustomModel | null {
  const name = hub.id.split('/')[1];
  const lowerName = name.toLowerCase();
  // "gemma-2-2b-it-q4f16_1" fits a tuned "gemma-2-2b-it-farsi-q4f16_1" too
  const engine = engines
    .map(({ model_id, model_lib }) => {
      const base = model_id.toLowerCase().match(/^(.+)-(q\df\d\d(?:_\d)?)-mlc$/);
      return { model_lib, family: base?.[1] ?? '', format: base?.[2] ?? '' };
    })
    .filter(
      ({ family, format }) =>
        family && lowerName.startsWith(family) && lowerName.includes(`-${format}`)
    )
    .sort((a, b) => b.family.length - a.family.length)[0];
  if (!engine) return null;
  return {
    id: name,
    stage: 'mt',
    nameEn: name,
    nameFa: name,
    approxMB: toMB(hub.siblings.reduce((sum, { size }) => sum + (size ?? 0), 0)),
    store: 'cache-api',
    sourceLabel: `Hugging Face (${hub.id})`,
    preferredDevice: 'webgpu',
    mtKind: 'webllm',
    lang: 'multi',
    url: `${HUB}/${hub.id}`,
    engineUrl: engine.model_lib,
  };
}

/**
 * Looks at a pasted link before anything is downloaded: which step the model is for, how
 * large it is, and whether a browser can run it.
 */
export async function checkModelLink(link: string): Promise<ModelLinkResult> {
  const parsed = parseModelLink(link);
  if (!parsed) return refuse('notALink');

  const response = await fetch(`${HUB}/api/models/${parsed.repo}?blobs=true`).catch(() => null);
  if (response?.status === 401 || response?.status === 404) return refuse('notFound');
  if (!response?.ok) return refuse('busy');
  const hub = (await response.json()) as HubModel;
  if (hub.gated) return refuse('gated');

  const has = (pattern: RegExp) => hub.siblings.some(({ rfilename }) => pattern.test(rfilename));
  if (has(/^(mlc-chat-config|ndarray-cache)\.json$/)) {
    const { prebuiltAppConfig } = await import('@mlc-ai/web-llm');
    const model = findLanguageModel(hub, prebuiltAppConfig.model_list);
    return model ? { ok: true, model } : refuse('noEngine');
  }

  const voice = findVoice(hub, parsed.file);
  if (typeof voice === 'string') return refuse(voice);
  if (voice?.url) {
    const lang = await readVoiceLanguage(voice.url);
    return lang === 'fa' || lang === 'en'
      ? { ok: true, model: { ...voice, lang } }
      : refuse(lang);
  }
  const model = findOnnxModel(hub);
  if (model) return { ok: true, model };
  return refuse(has(/\.gguf$/) ? 'gguf' : 'format');
}
