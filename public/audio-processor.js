// AudioWorkletProcessor that batches mono PCM frames and posts them to the offscreen pipeline.
class AvaDubAudioProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.bufferSize = 2048;
    this.buffer = new Float32Array(this.bufferSize);
    this.writeIndex = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) {
      return true;
    }

    const ch0 = input[0];
    const ch1 = input.length > 1 ? input[1] : null;
    if (!ch0) return true;

    for (let i = 0; i < ch0.length; i++) {
      // Downmix stereo to mono cleanly
      this.buffer[this.writeIndex++] = ch1 ? (ch0[i] + ch1[i]) * 0.5 : ch0[i];
      if (this.writeIndex >= this.bufferSize) {
        const chunk = this.buffer;
        this.port.postMessage(chunk, [chunk.buffer]);
        this.buffer = new Float32Array(this.bufferSize);
        this.writeIndex = 0;
      }
    }

    return true;
  }
}

registerProcessor('avadub-audio-processor', AvaDubAudioProcessor);
