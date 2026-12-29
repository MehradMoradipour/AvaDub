type CreatePiperPhonemizeFn = (moduleArg: {
  print: (line: string) => void;
  printErr: (line: string) => void;
  locateFile: (file: string) => string;
  getPreloadedPackage?: (name: string, size: number) => ArrayBuffer | null;
  instantiateWasm?: (
    imports: WebAssembly.Imports,
    successCallback: (instance: WebAssembly.Instance) => void
  ) => Record<string, never>;
}) => Promise<{ callMain: (args: string[]) => void }>;

let piperAssetsPromise: Promise<{
  wasmModule: WebAssembly.Module;
  dataBuf: ArrayBuffer;
}> | null = null;

/**
 * Fetches and pre-compiles piper_phonemize.wasm (620 KB) + piper_phonemize.data (17.6 MB)
 * ONCE per offscreen lifetime instead of re-reading 18.3 MB from disk on every single sentence!
 */
function ensurePiperAssets(baseUrl: string): Promise<{
  wasmModule: WebAssembly.Module;
  dataBuf: ArrayBuffer;
}> {
  if (!piperAssetsPromise) {
    piperAssetsPromise = Promise.all([
      fetch(`${baseUrl}piper_phonemize.wasm`)
        .then((r) => {
          if (!r.ok) throw new Error(`Failed to load piper_phonemize.wasm (${r.status})`);
          return r.arrayBuffer();
        })
        .then((buf) => WebAssembly.compile(buf)),
      fetch(`${baseUrl}piper_phonemize.data`).then((r) => {
        if (!r.ok) throw new Error(`Failed to load piper_phonemize.data (${r.status})`);
        return r.arrayBuffer();
      }),
    ])
      .then(([wasmModule, dataBuf]) => ({ wasmModule, dataBuf }))
      .catch((err) => {
        piperAssetsPromise = null;
        throw err;
      });
  }
  return piperAssetsPromise;
}

/** The sounds of a text as numbers, for the Piper voices. */
export async function phonemizeText(text: string, espeakVoice: string): Promise<number[]> {
  const factory = (globalThis as unknown as { createPiperPhonemize?: CreatePiperPhonemizeFn })
    .createPiperPhonemize;
  if (typeof factory !== 'function') {
    throw new Error('Local piper_phonemize runtime is not loaded');
  }
  const baseUrl = chrome.runtime.getURL('wasm/');
  const { wasmModule, dataBuf } = await ensurePiperAssets(baseUrl);

  return new Promise<number[]>((resolve, reject) => {
    const collected: number[] = [];
    let settled = false;

    void factory({
      print: (line: string) => {
        try {
          const parsed = JSON.parse(line) as { phoneme_ids?: number[] };
          if (Array.isArray(parsed.phoneme_ids)) {
            collected.push(...parsed.phoneme_ids);
          }
        } catch {
          // Ignore non-JSON output
        }
      },
      printErr: (line: string) => {
        if (!settled && line.trim()) {
          settled = true;
          reject(new Error(line));
        }
      },
      locateFile: (file: string) => `${baseUrl}${file}`,
      getPreloadedPackage: () => dataBuf,
      instantiateWasm: (imports, successCallback) => {
        void WebAssembly.instantiate(wasmModule, imports)
          .then((instance) => successCallback(instance))
          .catch((err) => {
            if (!settled) {
              settled = true;
              reject(err);
            }
          });
        return {};
      },
    })
      .then((mod) => {
        mod.callMain([
          '-l',
          espeakVoice,
          '--input',
          JSON.stringify([{ text }]),
          '--espeak_data',
          '/espeak-ng-data',
        ]);
        if (!settled) {
          settled = true;
          resolve(collected);
        }
      })
      .catch((err) => {
        if (!settled) {
          settled = true;
          reject(err);
        }
      });
  });
}
