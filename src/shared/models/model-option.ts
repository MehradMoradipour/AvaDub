import type { LanguageCode } from '../languages';
import type { PipelineStage } from '../types';

export type ComputeDevice = 'webgpu' | 'wasm';
export type QuantizationDtype = 'fp32' | 'fp16' | 'q8' | 'q4' | 'q4f16';

export interface SelectableModelOption {
  id: string;
  nameEn: string;
  nameFa: string;
  /** Size of the download. */
  approxMB: number;
  /** The same without a graphics card, where some models use smaller files. */
  processorMB?: number;
  store: 'cache-api' | 'opfs' | 'built-in';
  sourceLabel: string;
  preferredDevice?: ComputeDevice;
  dtype?: QuantizationDtype;
  mtKind?: 'firefox' | 'nllb' | 'webllm';
  /** On the processor it would need more memory than a browser gives to one program. */
  graphicsCardOnly?: boolean;
  lang?: Exclude<LanguageCode, 'auto'> | 'multi';
  /** The model whose files this one uses, when several share one download. */
  filesId?: string;
  /** Works, but is not one of the tested recommendations. */
  experimental?: boolean;
}

export interface CloudModelOption {
  id: string;
  nameEn: string;
  nameFa: string;
}

/** A model the user added with a link from Hugging Face. */
export interface CustomModel extends SelectableModelOption {
  stage: PipelineStage;
  /** Address of the voice file or of the language model. */
  url?: string;
  /** Program file that runs a language model on the graphics card. */
  engineUrl?: string;
}
