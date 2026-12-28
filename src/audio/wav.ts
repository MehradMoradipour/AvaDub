/**
 * Zero-dependency RIFF WAV encoders for local Piper TTS, Gemini TTS, and Cloud ASR.
 * Kept separate from onnxruntime-web so lightweight bundles never pull ORT into memory.
 */

function writeAscii(view: DataView, offset: number, str: string): void {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

/**
 * Encodes mono Float32 PCM samples into a 16-bit PCM WAV ArrayBuffer.
 */
export function pcmToWavBuffer(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const numChannels = 1;
  const headerBytes = 44;
  const dataBytes = samples.length * 2;
  const buffer = new ArrayBuffer(headerBytes + dataBytes);
  const view = new DataView(buffer);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, buffer.byteLength - 8, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * 2, true);
  view.setUint16(32, numChannels * 2, true);
  view.setUint16(34, 16, true);
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = headerBytes;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const clamped = s < -1 ? -1 : s > 1 ? 1 : s;
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return buffer;
}

/**
 * Wraps raw 16-bit signed little-endian mono PCM (e.g. Gemini TTS 24 kHz)
 * into a standard 44-byte RIFF WAV ArrayBuffer playable by Web Audio API.
 */
export function wrapPcm16ToWav(pcmBytes: Uint8Array, sampleRate = 24000): ArrayBuffer {
  const headerBytes = 44;
  const buf = new ArrayBuffer(headerBytes + pcmBytes.byteLength);
  const view = new DataView(buf);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, buf.byteLength - 8, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(view, 36, 'data');
  view.setUint32(40, pcmBytes.byteLength, true);

  new Uint8Array(buf, headerBytes).set(pcmBytes);
  return buf;
}

/** Length of a 16-bit mono WAV made by this app, or 0 for other audio such as MP3. */
export function getWavDurationMs(wav: ArrayBuffer): number {
  if (wav.byteLength <= 44) return 0;
  const view = new DataView(wav);
  const isWav = view.getUint32(0) === 0x52494646; // "RIFF"
  return isWav ? ((wav.byteLength - 44) / (2 * view.getUint32(24, true))) * 1000 : 0;
}
