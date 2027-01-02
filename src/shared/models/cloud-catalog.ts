/**
 * Pure static cloud voice & region catalogs (zero runtime dependencies)
 * so the settings page renders all BYOK dropdowns without bundling ONNX/audio code.
 */

export const GEMINI_TTS_VOICES = [
  { id: 'Aoede', labelEn: 'Aoede (Warm Female)', labelFa: 'Aoede (زن — گرم و طبیعی)' },
  { id: 'Kore', labelEn: 'Kore (Clear Female)', labelFa: 'Kore (زن — شفاف)' },
  { id: 'Puck', labelEn: 'Puck (Friendly Male)', labelFa: 'Puck (مرد — صمیمی)' },
  { id: 'Charon', labelEn: 'Charon (Deep Male)', labelFa: 'Charon (مرد — عمیق)' },
  { id: 'Fenrir', labelEn: 'Fenrir (Energetic Male)', labelFa: 'Fenrir (مرد — پرانرژی)' },
] as const;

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
