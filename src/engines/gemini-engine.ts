import { normalizePersianText } from '../shared/persian';
import { colloquializeIranianPersian } from '../shared/persian-g2p';
import {
  buildTtsTranslationSystemPrompt,
  type TranslationPromptContext,
} from '../shared/prompts';
import { ENGLISH_LANG_LABELS } from '../shared/tiers';
import {
  isPersianLanguage,
  type LanguageCode,
  type TargetLanguageCode,
} from '../shared/types';
import { pcmToWavBuffer } from './local-tts';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const GEMINI_TEXT_AUDIO_MODEL = 'gemini-2.5-flash';
const GEMINI_TTS_MODEL = 'gemini-2.5-flash-preview-tts';

export const GEMINI_TTS_VOICES = [
  { id: 'Aoede', labelEn: 'Aoede (Warm Female)', labelFa: 'Aoede (زن — گرم و طبیعی)' },
  { id: 'Kore', labelEn: 'Kore (Clear Female)', labelFa: 'Kore (زن — شفاف)' },
  { id: 'Puck', labelEn: 'Puck (Friendly Male)', labelFa: 'Puck (مرد — صمیمی)' },
  { id: 'Charon', labelEn: 'Charon (Deep Male)', labelFa: 'Charon (مرد — عمیق)' },
  { id: 'Fenrir', labelEn: 'Fenrir (Energetic Male)', labelFa: 'Fenrir (مرد — پرانرژی)' },
] as const;

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToUint8Array(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

/**
 * Wraps raw 16-bit signed little-endian mono PCM (returned by Gemini TTS at 24 kHz)
 * into a standard 44-byte RIFF WAV ArrayBuffer playable by Web Audio API.
 */
export function wrapPcm16ToWav(pcmBytes: Uint8Array, sampleRate = 24000): ArrayBuffer {
  const headerBytes = 44;
  const buf = new ArrayBuffer(headerBytes + pcmBytes.byteLength);
  const view = new DataView(buf);
  const writeAscii = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, buf.byteLength - 8, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, pcmBytes.byteLength, true);

  new Uint8Array(buf, headerBytes).set(pcmBytes);
  return buf;
}

function parseSampleRateFromMime(mimeType?: string): number {
  if (!mimeType) return 24000;
  const match = mimeType.match(/rate=(\d+)/i);
  return match ? Number(match[1]) || 24000 : 24000;
}

async function callGeminiJson(
  model: string,
  apiKey: string,
  body: Record<string, unknown>
): Promise<{
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string;
        inlineData?: { mimeType?: string; data?: string };
      }>;
    };
  }>;
  error?: { message?: string };
}> {
  const key = apiKey.trim();
  if (!key) {
    throw new Error('Gemini API key is missing. Add your free key in the Models / API tab.');
  }

  const res = await fetch(
    `${GEMINI_API_BASE}/${model}:generateContent?key=${encodeURIComponent(key)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }
  );

  const json = (await res.json().catch(() => ({}))) as {
    candidates?: Array<{
      content?: {
        parts?: Array<{
          text?: string;
          inlineData?: { mimeType?: string; data?: string };
        }>;
      };
    }>;
    error?: { message?: string };
  };

  if (!res.ok) {
    throw new Error(json.error?.message || `Gemini API error (${res.status})`);
  }
  return json;
}

/**
 * Gemini 2.5 Flash multimodal ASR: transcribes 16 kHz mono PCM speech accurately.
 */
export async function geminiTranscribeAudio(
  apiKey: string,
  pcm16k: Float32Array,
  sourceLang: LanguageCode
): Promise<string> {
  const wavBuf = pcmToWavBuffer(pcm16k, 16000);
  const b64 = arrayBufferToBase64(wavBuf);
  const langHint = ENGLISH_LANG_LABELS[sourceLang] || 'the spoken language';

  const data = await callGeminiJson(GEMINI_TEXT_AUDIO_MODEL, apiKey, {
    contents: [
      {
        parts: [
          {
            text: `Transcribe this spoken audio accurately in ${langHint}. Ignore background music or noise. Output ONLY the exact spoken words, or an empty string if there is no speech.`,
          },
          {
            inlineData: {
              mimeType: 'audio/wav',
              data: b64,
            },
          },
        ],
      },
    ],
    generationConfig: {
      temperature: 0,
      maxOutputTokens: 160,
    },
  });

  const text = data.candidates?.[0]?.content?.parts
    ?.map((p) => p.text ?? '')
    .join(' ')
    .trim();
  return text || '';
}

/**
 * Gemini 2.5 Flash Daily Spoken Persian Translator: produces natural everyday
 * conversational Persian (فارسی محاوره‌ای و روزمره) for dubbing.
 */
export async function geminiTranslateText(
  apiKey: string,
  text: string,
  sourceLang: Exclude<LanguageCode, 'auto'>,
  targetLang: TargetLanguageCode,
  videoContext?: TranslationPromptContext
): Promise<string> {
  const trimmed = text.trim();
  if (!trimmed) return '';
  if (sourceLang === targetLang) {
    return isPersianLanguage(targetLang) ? normalizePersianText(trimmed) : trimmed;
  }

  const systemPrompt = buildTtsTranslationSystemPrompt(targetLang, {
    ...videoContext,
    sourceLang,
    compactModel: false,
  });

  const data = await callGeminiJson(GEMINI_TEXT_AUDIO_MODEL, apiKey, {
    systemInstruction: {
      parts: [{ text: systemPrompt }],
    },
    contents: [
      {
        role: 'user',
        parts: [{ text: trimmed }],
      },
    ],
    generationConfig: {
      temperature: 0.2,
      maxOutputTokens: 200,
    },
  });

  const raw =
    data.candidates?.[0]?.content?.parts
      ?.map((p) => p.text ?? '')
      .join(' ')
      .replace(/\*{1,3}|`/g, '')
      .replace(/^["«']+|["»']+$/g, '')
      .trim() ?? '';

  if (targetLang === 'fa') {
    return colloquializeIranianPersian(normalizePersianText(raw));
  }
  return targetLang === 'prs' ? normalizePersianText(raw) : raw;
}

/**
 * Gemini 2.5 Flash Preview TTS: studio-quality voice synthesis with explicit
 * Tehran Iranian Persian (fa-IR) vs Kabul Afghan Dari (fa-AF) accent separation.
 */
export async function geminiSynthesizeSpeech(
  apiKey: string,
  text: string,
  targetLang: TargetLanguageCode,
  voiceName = 'Aoede'
): Promise<ArrayBuffer> {
  const trimmed = text.trim();
  if (!trimmed) return new ArrayBuffer(0);

  const instruction =
    targetLang === 'fa'
      ? `Read the following line aloud in an authentic, natural Tehran Iranian Persian (fa-IR) accent — like a native Iranian YouTuber. Strictly use Iranian Persian pronunciation (NOT Afghan Dari, NOT Tajik, NOT Arabic accent). Do not add any extra words:\n${trimmed}`
      : targetLang === 'prs'
        ? `Read the following line aloud in an authentic, natural Kabul Afghan Dari (fa-AF) accent — like a native Afghan narrator. Strictly use Afghan Dari pronunciation (NOT Iranian Tehrani accent). Do not add any extra words:\n${trimmed}`
        : `Say the following sentence naturally and clearly (do not add extra words):\n${trimmed}`;

  const data = await callGeminiJson(GEMINI_TTS_MODEL, apiKey, {
    contents: [
      {
        parts: [{ text: instruction }],
      },
    ],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName: voiceName || 'Aoede',
          },
        },
      },
    },
  });

  const audioPart = data.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
  if (!audioPart?.inlineData?.data) {
    throw new Error('Gemini TTS returned no audio data');
  }

  const rawBytes = base64ToUint8Array(audioPart.inlineData.data);
  const mime = audioPart.inlineData.mimeType || '';
  if (mime.includes('wav')) {
    return rawBytes.buffer.slice(
      rawBytes.byteOffset,
      rawBytes.byteOffset + rawBytes.byteLength
    ) as ArrayBuffer;
  }
  const sampleRate = parseSampleRateFromMime(mime);
  return wrapPcm16ToWav(rawBytes, sampleRate);
}
