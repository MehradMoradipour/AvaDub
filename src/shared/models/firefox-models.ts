import type { LanguageCode } from '../languages';

/** Mozilla's public storage for the translation models that Firefox uses. */
const MODEL_BASE_URL =
  'https://storage.googleapis.com/moz-fx-translations-data--303e-prod-translations-data/models';

export const FIREFOX_MODEL_CACHE = 'avadub-firefox-models';

type SpokenLanguage = Exclude<LanguageCode, 'auto'>;
/** Every model translates to or from English. */
export type ModelPair = 'en-fa' | `${Exclude<SpokenLanguage, 'en' | 'prs'>}-en`;

export interface ModelFiles {
  model: string;
  vocab: string;
  shortlist: string;
}

type DownloadedPair = Exclude<ModelPair, 'en-fa'>;

/** Training run and size of the model that Firefox ships for each pair. */
const DOWNLOADED_MODELS: Record<DownloadedPair, { run: string; approxMB: number }> = {
  'de-en': { run: 'retrain_hr2_WZOW24i4QJmIib61LeHfwg', approxMB: 25 },
  'fr-en': { run: 'retrain_hr_EFgIftH_RrCyzl5gjemVNg', approxMB: 26 },
  'es-en': { run: 'retrain_hr_HbNjJ60BTwmVTbhfFxuduA', approxMB: 26 },
  'ar-en': { run: 'retrain_base-memory_X9fDxFreTOCslPKzb1CXTg', approxMB: 26 },
  'tr-en': { run: 'statmt_xxxxxxxxRxSxxxxxxxxxxA', approxMB: 15 },
  'ru-en': { run: 'next26_RSpwfHrcSUC_rKTnhOEXzw', approxMB: 25 },
  'zh-en': { run: 'cjk_retrain_base-memory_cNY_yaJCStGwnTeXgW8A5w', approxMB: 38 },
  'ja-en': { run: 'cjk_retrain_base-memory_NLRJLD_pQFyrvgKtbie2nA', approxMB: 38 },
  'ko-en': { run: 'cjk_retrain_base-memory_QgYNtG3BTzKBFSV1wl06Pg', approxMB: 37 },
  'it-en': { run: 'retrain_hr_d1nPDwVeSD6t-HdtWA4xNg', approxMB: 26 },
  'pt-en': { run: 'retrain_hr_drxrs5bGSsOWvfK9lyZISw', approxMB: 26 },
  'hi-en': { run: 'h1-2025_IcUQD-GbSJWB6WV08oDoEw', approxMB: 16 },
  'fa-en': { run: 'h1-2025_dyvKzoMQToKWHx7bbP-TtQ', approxMB: 15 },
};

/** Id of a translation model in the settings and in the storage list. */
export function getFirefoxModelId(pair: ModelPair): string {
  return `firefox-${pair}`;
}

/** Models for other languages. They are downloaded when a video needs them. */
export const DOWNLOADED_PAIRS = (Object.keys(DOWNLOADED_MODELS) as DownloadedPair[]).map(
  (pair) => ({ pair, approxMB: DOWNLOADED_MODELS[pair].approxMB })
);

/** Addresses of the three files of a model. English to Persian is part of the extension. */
export function getModelFiles(pair: ModelPair, extensionBaseUrl: string): ModelFiles {
  const base =
    pair === 'en-fa'
      ? `${extensionBaseUrl}models/en-fa`
      : `${MODEL_BASE_URL}/${pair}/${DOWNLOADED_MODELS[pair].run}/exported`;
  const code = pair.replace('-', '');
  return {
    model: `${base}/model.${code}.intgemm.alphas.bin.gz`,
    vocab: `${base}/vocab.${code}.spm.gz`,
    shortlist: `${base}/lex.50.50.${code}.s2t.bin.gz`,
  };
}

/** Models to run one after the other. Other languages reach Persian through English. */
export function getTranslationRoute(source: SpokenLanguage, target: SpokenLanguage): ModelPair[] {
  const from = source === 'prs' ? 'fa' : source;
  const to = target === 'prs' ? 'fa' : target;
  if (from === to) return [];
  const route: ModelPair[] = [];
  if (from !== 'en') route.push(`${from}-en`);
  if (to === 'fa') route.push('en-fa');
  return route;
}
