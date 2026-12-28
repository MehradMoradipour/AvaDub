import { ELEVENLABS_VOICES } from './cloud-catalog';
import { isPersianLanguage, type AvaDubSettings, type TtsProvider } from './types';

export type VoiceGender = 'female' | 'male';
/** Voices for the people in a video, best first. */
export type VoicePool = Record<VoiceGender, string[]>;

const PERSIAN_VOICES: VoicePool = {
  female: ['fa_IR-mana-medium', 'fa_IR-magnoliasis-medium', 'fa-haaniye_low'],
  male: ['fa_IR-ganji-medium', 'fa_IR-amir-medium', 'fa_IR-reza_ibrahim-medium'],
};

const ENGLISH_VOICES: VoicePool = {
  female: ['en_US-hfc_female-medium', 'en_US-kristin-medium', 'en_US-lessac-medium'],
  male: ['en_US-joe-medium', 'en_US-norman-medium', 'en_US-john-medium'],
};

const unique = (ids: string[]) => [...new Set(ids.filter(Boolean))];

export function getVoicePool(settings: AvaDubSettings, provider: TtsProvider): VoicePool {
  const isPersian = isPersianLanguage(settings.targetLang);
  switch (provider) {
    case 'azure':
      return isPersian
        ? { female: ['fa-IR-DilaraNeural'], male: ['fa-IR-FaridNeural'] }
        : { female: ['en-US-JennyNeural'], male: ['en-US-GuyNeural'] };
    case 'gemini':
      return { female: ['Aoede', 'Kore'], male: ['Puck', 'Charon', 'Fenrir'] };
    case 'openai':
      return { female: ['nova', 'shimmer'], male: ['onyx'] };
    case 'elevenlabs': {
      const custom = settings.elevenlabsCustomVoiceId?.trim();
      if (settings.elevenlabsVoiceId === 'custom' && custom) {
        return { female: [custom], male: [custom] };
      }
      const [rachel, adam, bella, josh] = ELEVENLABS_VOICES.map(({ id }) => id);
      return { female: [rachel, bella], male: [adam, josh] };
    }
    default:
      return isPersian
        ? {
            female: unique([settings.femaleVoiceId, ...PERSIAN_VOICES.female]),
            male: unique([settings.maleVoiceId, ...PERSIAN_VOICES.male]),
          }
        : ENGLISH_VOICES;
  }
}

/** A voice nobody else has yet, or the first one when all are taken. */
export function pickVoice(pool: VoicePool, gender: VoiceGender, taken: string[]): string {
  return pool[gender].find((id) => !taken.includes(id)) ?? pool[gender][0];
}

/** The voice to use while the chosen one is not ready, if possible of the same gender. */
export function pickSubstitute(
  pool: VoicePool,
  wanted: string,
  available: string[]
): string | undefined {
  const sameGender = Object.values(pool).find((ids) => ids.includes(wanted)) ?? [];
  return available.find((id) => sameGender.includes(id)) ?? available[0];
}
