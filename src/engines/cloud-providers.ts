import { normalizePersianText } from '../shared/persian';
import { colloquializeIranianPersian } from '../shared/persian-g2p';
import {
  buildTtsTranslationSystemPrompt,
  type TranslationPromptContext,
} from '../shared/prompts';
import {
  isPersianLanguage,
  type LanguageCode,
  type TargetLanguageCode,
} from '../shared/types';
import { pcmToWavBuffer } from './local-tts';

export const OPENAI_TTS_VOICES = [
  { id: 'nova', labelEn: 'Nova (Warm Female)', labelFa: 'Nova (زن — گرم)' },
  { id: 'alloy', labelEn: 'Alloy (Balanced)', labelFa: 'Alloy (متعادل)' },
  { id: 'onyx', labelEn: 'Onyx (Deep Male)', labelFa: 'Onyx (مرد — عمیق)' },
  { id: 'shimmer', labelEn: 'Shimmer (Clear Female)', labelFa: 'Shimmer (زن — شفاف)' },
] as const;

export const AZURE_TTS_VOICES = [
  { id: 'fa-IR-DilaraNeural', labelEn: 'Dilara · Iranian Female ★', labelFa: 'دلارا · زن ایرانی ★' },
  { id: 'fa-IR-FaridNeural', labelEn: 'Farid · Iranian Male ★', labelFa: 'فرید · مرد ایرانی ★' },
  { id: 'en-US-JennyNeural', labelEn: 'Jenny · English Female', labelFa: 'Jenny · زن انگلیسی' },
  { id: 'en-US-GuyNeural', labelEn: 'Guy · English Male', labelFa: 'Guy · مرد انگلیسی' },
] as const;

export const AZURE_SPEECH_REGIONS = [
  'eastus',
  'westeurope',
  'germanywestcentral',
  'westus2',
  'northeurope',
  'uksouth',
  'uaenorth',
  'southeastasia',
] as const;

export const ELEVENLABS_VOICES = [
  { id: '21m00Tcm4TlvDq8ikWAM', labelEn: 'Rachel · Natural Female', labelFa: 'Rachel · زن طبیعی' },
  { id: 'pNInz6obpgDQGcFmaJgB', labelEn: 'Adam · Deep Male', labelFa: 'Adam · مرد عمیق' },
  { id: 'EXAVITQu4vr4xnSDxMaL', labelEn: 'Bella · Warm Female', labelFa: 'Bella · زن گرم' },
  { id: 'TxGEqnHWrfWFTfGW9XjX', labelEn: 'Josh · Young Male', labelFa: 'Josh · مرد جوان' },
  { id: 'custom', labelEn: 'Custom Voice ID (Iranian ★)', labelFa: 'شناسه صدای دلخواه ایرانی ★' },
] as const;

/**
 * OpenAI Whisper / gpt-4o-mini-transcribe ASR adapter.
 */
export async function openaiTranscribeAudio(
  apiKey: string,
  pcm16k: Float32Array,
  sourceLang: LanguageCode
): Promise<string> {
  const key = apiKey.trim();
  if (!key) {
    throw new Error('OpenAI API key is missing. Add your key in the Models tab.');
  }

  const wavBuf = pcmToWavBuffer(pcm16k, 16000);
  const form = new FormData();
  form.append('file', new Blob([wavBuf], { type: 'audio/wav' }), 'chunk.wav');
  form.append('model', 'whisper-1');
  if (sourceLang !== 'auto') {
    // OpenAI Whisper API uses ISO-639-1 2-letter codes ('prs' maps to 'fa')
    form.append('language', sourceLang === 'prs' ? 'fa' : sourceLang);
  }

  const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}` },
    body: form,
  });

  const data = (await res.json().catch(() => ({}))) as {
    text?: string;
    error?: { message?: string };
  };
  if (!res.ok) {
    throw new Error(data.error?.message || `OpenAI ASR error (${res.status})`);
  }
  return (data.text || '').trim();
}

/**
 * OpenAI GPT-4o-mini Daily Spoken Persian Translator adapter.
 */
export async function openaiTranslateText(
  apiKey: string,
  text: string,
  sourceLang: Exclude<LanguageCode, 'auto'>,
  targetLang: TargetLanguageCode,
  videoContext?: TranslationPromptContext
): Promise<string> {
  const key = apiKey.trim();
  if (!key) {
    throw new Error('OpenAI API key is missing. Add your key in the Models tab.');
  }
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

  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'gpt-4o-mini',
      temperature: 0.2,
      max_tokens: 200,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: trimmed },
      ],
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    choices?: Array<{ message?: { content?: string } }>;
    error?: { message?: string };
  };
  if (!res.ok) {
    throw new Error(data.error?.message || `OpenAI MT error (${res.status})`);
  }

  const raw = (data.choices?.[0]?.message?.content || '')
    .replace(/\*{1,3}|`/g, '')
    .replace(/^["«']+|["»']+$/g, '')
    .trim();
  if (targetLang === 'fa') {
    return colloquializeIranianPersian(normalizePersianText(raw));
  }
  return targetLang === 'prs' ? normalizePersianText(raw) : raw;
}

/**
 * OpenAI TTS adapter (`tts-1`, WAV output directly playable by Web Audio API).
 */
export async function openaiSynthesizeSpeech(
  apiKey: string,
  text: string,
  voiceName = 'nova',
  speed = 1.0
): Promise<ArrayBuffer> {
  const key = apiKey.trim();
  if (!key) {
    throw new Error('OpenAI API key is missing. Add your key in the Models tab.');
  }
  const trimmed = text.trim();
  if (!trimmed) return new ArrayBuffer(0);

  const res = await fetch('https://api.openai.com/v1/audio/speech', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'tts-1',
      voice: voiceName || 'nova',
      input: trimmed,
      response_format: 'wav',
      speed: Math.max(0.75, Math.min(1.5, speed)),
    }),
  });

  if (!res.ok) {
    const errJson = (await res.json().catch(() => ({}))) as {
      error?: { message?: string };
    };
    throw new Error(errJson.error?.message || `OpenAI TTS error (${res.status})`);
  }
  return await res.arrayBuffer();
}

/**
 * Escapes XML special characters for safe Microsoft Azure SSML payloads.
 */
function escapeXml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Builds clean Azure SSML with explicit Iranian Persian (fa-IR) or English locale
 * and natural prosody rate adjustment.
 */
export function buildAzureSsml(
  text: string,
  voiceName = 'fa-IR-DilaraNeural',
  speed = 1.0
): string {
  const safeVoice = /^[a-zA-Z0-9-]+$/.test(voiceName) ? voiceName : 'fa-IR-DilaraNeural';
  const lang = safeVoice.startsWith('en-') ? 'en-US' : 'fa-IR';
  const clamped = Math.max(0.75, Math.min(1.5, speed));
  const ratePct = Math.round((clamped - 1) * 100);
  const rateStr = `${ratePct >= 0 ? '+' : ''}${ratePct}%`;
  return `<speak version="1.0" xml:lang="${lang}"><voice name="${safeVoice}"><prosody rate="${rateStr}">${escapeXml(text.trim())}</prosody></voice></speak>`;
}

/**
 * Microsoft Azure AI Speech Neural TTS adapter (500,000 chars/month Free F0 tier).
 * Supports native Iranian Persian voices: fa-IR-DilaraNeural (Female) & fa-IR-FaridNeural (Male).
 */
export async function azureSynthesizeSpeech(
  apiKey: string,
  region: string,
  text: string,
  voiceName = 'fa-IR-DilaraNeural',
  speed = 1.0
): Promise<ArrayBuffer> {
  const key = apiKey.trim();
  if (!key) {
    throw new Error('Azure Speech key is missing. Add your free F0 key in the Models tab.');
  }
  const cleanRegion = (region || 'eastus').trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
  if (!cleanRegion) {
    throw new Error('Azure Speech region is missing (e.g. eastus or westeurope).');
  }
  const trimmed = text.trim();
  if (!trimmed) return new ArrayBuffer(0);

  const ssml = buildAzureSsml(trimmed, voiceName, speed);
  const res = await fetch(
    `https://${cleanRegion}.tts.speech.microsoft.com/cognitiveservices/v1`,
    {
      method: 'POST',
      headers: {
        'Ocp-Apim-Subscription-Key': key,
        'Content-Type': 'application/ssml+xml; charset=utf-8',
        'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3',
        'User-Agent': 'AvaDubExtension/0.1.0',
      },
      body: ssml,
    }
  );

  if (!res.ok) {
    const errText = (await res.text().catch(() => '')).slice(0, 180);
    throw new Error(
      `Azure Speech error (${res.status})${errText ? `: ${errText}` : ' — check key & region'}`
    );
  }
  return await res.arrayBuffer();
}

/**
 * ElevenLabs Multilingual v2 TTS adapter (MP3 output decoded seamlessly by AudioContext.decodeAudioData).
 */
export async function elevenlabsSynthesizeSpeech(
  apiKey: string,
  text: string,
  voiceId = '21m00Tcm4TlvDq8ikWAM',
  customVoiceId = ''
): Promise<ArrayBuffer> {
  const key = apiKey.trim();
  if (!key) {
    throw new Error('ElevenLabs API key is missing. Add your key in the Models tab.');
  }
  const trimmed = text.trim();
  if (!trimmed) return new ArrayBuffer(0);

  const resolvedVoice =
    voiceId === 'custom' && customVoiceId.trim()
      ? customVoiceId.trim()
      : voiceId && voiceId !== 'custom'
        ? voiceId
        : customVoiceId.trim() || '21m00Tcm4TlvDq8ikWAM';
  const res = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(resolvedVoice)}`,
    {
      method: 'POST',
      headers: {
        'xi-api-key': key,
        'Content-Type': 'application/json',
        Accept: 'audio/mpeg',
      },
      body: JSON.stringify({
        text: trimmed,
        model_id: 'eleven_multilingual_v2',
        voice_settings: {
          stability: 0.5,
          similarity_boost: 0.75,
        },
      }),
    }
  );

  if (!res.ok) {
    const errJson = (await res.json().catch(() => ({}))) as {
      detail?: { message?: string } | string;
    };
    const detailMsg =
      typeof errJson.detail === 'string' ? errJson.detail : errJson.detail?.message;
    throw new Error(detailMsg || `ElevenLabs TTS error (${res.status})`);
  }
  return await res.arrayBuffer();
}
