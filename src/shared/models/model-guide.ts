import type { UiLanguage } from '../settings';
import type { PipelineStage } from '../types';

type Text = Record<UiLanguage, string>;

export interface ModelFormat {
  stage: PipelineStage;
  name: Text;
  detail: Text;
  /** A model of this kind that passed the check, to look at. */
  example: string;
}

/** The short guide next to the field for an own model. `model-link.ts` checks the same formats. */
export const MODEL_GUIDE: { title: Text; steps: Text[]; formats: ModelFormat[]; note: Text } = {
  title: { en: 'Add Your Own Model', fa: 'افزودن مدل دلخواه' },
  steps: [
    {
      en: 'Find a model on huggingface.co in one of the formats below.',
      fa: 'در huggingface.co مدلی با یکی از قالب‌های زیر پیدا کنید.',
    },
    {
      en: 'Copy the address of its page. For a voice, open its .onnx file and copy that address.',
      fa: 'نشانی صفحه مدل را کپی کنید. برای صدا، فایل onnx. آن را باز کنید و نشانی همان فایل را کپی کنید.',
    },
    {
      en: 'Paste it here. AvaDub checks the files first and downloads nothing yet.',
      fa: 'نشانی را اینجا بچسبانید. آواداب اول فایل‌ها را بررسی می‌کند و هنوز چیزی دانلود نمی‌شود.',
    },
  ],
  formats: [
    {
      stage: 'tts',
      name: { en: 'Voice: Piper', fa: 'صدا: Piper' },
      detail: {
        en: 'Persian or English. An .onnx file with an .onnx.json file next to it.',
        fa: 'فارسی یا انگلیسی. یک فایل onnx. که فایل onnx.json. هم کنارش باشد.',
      },
      example:
        'https://huggingface.co/rhasspy/piper-voices/blob/main/fa/fa_IR/gyro/medium/fa_IR-gyro-medium.onnx',
    },
    {
      stage: 'asr',
      name: { en: 'Speech recognition: Whisper or Moonshine', fa: 'تشخیص گفتار: Whisper یا Moonshine' },
      detail: {
        en: 'The version for browsers, with a folder named onnx.',
        fa: 'نسخه مخصوص مرورگر که پوشه‌ای به نام onnx دارد.',
      },
      example: 'https://huggingface.co/onnx-community/whisper-tiny',
    },
    {
      stage: 'mt',
      name: { en: 'Translation: NLLB', fa: 'ترجمه: NLLB' },
      detail: {
        en: 'Runs on the processor. The version for browsers, with a folder named onnx.',
        fa: 'روی پردازنده اجرا می‌شود. نسخه مخصوص مرورگر که پوشه‌ای به نام onnx دارد.',
      },
      example: 'https://huggingface.co/Xenova/nllb-200-distilled-600M',
    },
    {
      stage: 'mt',
      name: { en: 'Translation: language model in MLC format', fa: 'ترجمه: مدل زبانی با قالب MLC' },
      detail: {
        en: 'Needs a graphics card. The name ends in MLC, for example Gemma or Qwen from the page mlc-ai.',
        fa: 'کارت گرافیک لازم دارد. نامش با MLC تمام می‌شود، مثل Gemma یا Qwen در صفحه mlc-ai.',
      },
      example: 'https://huggingface.co/mlc-ai/gemma-2-2b-it-q4f16_1-MLC',
    },
  ],
  note: {
    en: 'GGUF files and models for Ollama do not run in a browser. Look for the same model with ONNX or MLC in its name.',
    fa: 'فایل‌های GGUF و مدل‌های Ollama در مرورگر اجرا نمی‌شوند. همان مدل را با ONNX یا MLC در نامش پیدا کنید.',
  },
};
