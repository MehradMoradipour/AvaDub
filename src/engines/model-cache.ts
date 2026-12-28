import { formatBytes } from '../shared/format';
import { ALL_LOCAL_MODEL_IDS, findModelOption } from '../shared/tiers';
import type { CachedModelInfo, StorageInventory } from '../shared/types';
export { formatBytes };

export const TRANSFORMERS_CACHE_NAME = 'transformers-cache';
export const WEBLLM_CACHE_NAMES = ['webllm/model', 'webllm/config', 'webllm/wasm'] as const;
export const PIPER_OPFS_DIR = 'avadub-piper';
export const VAD_OPFS_DIR = 'avadub-vad';
export const G2P_OPFS_DIR = 'avadub-g2p';
export const SPEAKER_OPFS_DIR = 'avadub-speaker';

const TRANSFORMERS_MATCHERS = ALL_LOCAL_MODEL_IDS.filter((id) => id.includes('/')).map((id) => ({
  id,
  needle: `/${id}/`,
}));

const WEBLLM_MATCHERS = ALL_LOCAL_MODEL_IDS.filter(
  (id) => !id.includes('/') && id.includes('MLC')
).map((id) => ({
  id,
  needle: id.replace(/-\d+k$/i, ''),
}));

async function measureCacheEntrySize(cache: Cache, req: Request): Promise<number> {
  try {
    const res = await cache.match(req);
    if (!res) return 0;
    const lenHeader = res.headers.get('content-length');
    if (lenHeader) {
      const n = Number(lenHeader);
      if (n > 0) return n;
    }
    const blob = await res.clone().blob();
    return blob.size;
  } catch {
    return 0;
  }
}

function createEmptyInventory(): StorageInventory {
  const models: Record<string, CachedModelInfo> = {};
  for (const id of ALL_LOCAL_MODEL_IDS) {
    const opt = findModelOption(id);
    models[id] = {
      modelId: id,
      cached: false,
      bytes: 0,
      fileCount: 0,
      store: opt?.store ?? 'cache-api',
    };
  }
  return {
    totalCachedBytes: 0,
    browserUsageBytes: 0,
    quotaBytes: 0,
    models,
  };
}

/**
 * Inspects actual cached local AI model weights stored in Browser Cache API
 * ('transformers-cache') and OPFS ('avadub-piper') so the UI shows real status & sizes.
 */
export async function inspectModelCache(): Promise<StorageInventory> {
  const inv = createEmptyInventory();

  // 1. Scan Transformers.js & WebLLM Cache API entries in parallel
  if (typeof caches !== 'undefined') {
    const scanTransformers = async () => {
      try {
        const cache = await caches.open(TRANSFORMERS_CACHE_NAME);
        const requests = await cache.keys();
        const matched: Array<{ req: Request; modelId: string }> = [];
        for (const req of requests) {
          const url = req.url;
          for (const m of TRANSFORMERS_MATCHERS) {
            if (url.includes(m.needle)) {
              matched.push({ req, modelId: m.id });
              break;
            }
          }
        }
        const sizes = await Promise.all(
          matched.map((item) => measureCacheEntrySize(cache, item.req))
        );
        for (let i = 0; i < matched.length; i++) {
          const entry = inv.models[matched[i].modelId];
          if (!entry) continue;
          entry.fileCount += 1;
          entry.bytes += sizes[i];
          if (entry.bytes > 5 * 1024 * 1024) {
            entry.cached = true;
          }
        }
      } catch {
        // Cache API unavailable in restricted environments
      }
    };

    const scanWebLlmBucket = async (bucketName: string) => {
      try {
        const cache = await caches.open(bucketName);
        const requests = await cache.keys();
        const matched: Array<{ req: Request; modelId: string }> = [];
        for (const req of requests) {
          const url = req.url;
          for (const m of WEBLLM_MATCHERS) {
            if (url.includes(m.needle)) {
              matched.push({ req, modelId: m.id });
              break;
            }
          }
        }
        const sizes = await Promise.all(
          matched.map((item) => measureCacheEntrySize(cache, item.req))
        );
        for (let i = 0; i < matched.length; i++) {
          const entry = inv.models[matched[i].modelId];
          if (!entry) continue;
          entry.fileCount += 1;
          entry.bytes += sizes[i];
          // WebLLM shards are ~30-50 MB each; > 50 MB confirms weights are cached
          if (entry.bytes > 50 * 1024 * 1024) {
            entry.cached = true;
          }
        }
      } catch {
        // Bucket does not exist yet
      }
    };

    await Promise.all([
      scanTransformers(),
      ...WEBLLM_CACHE_NAMES.map((b) => scanWebLlmBucket(b)),
    ]);
  }

  // 2. Scan Piper TTS OPFS directory
  if (typeof navigator !== 'undefined' && navigator.storage?.getDirectory) {
    try {
      const root = await navigator.storage.getDirectory();
      const dir = await root.getDirectoryHandle(PIPER_OPFS_DIR, { create: false });
      const dirEntries = (
        dir as unknown as {
          entries?: () => AsyncIterable<[string, FileSystemHandle]>;
        }
      ).entries;

      if (typeof dirEntries === 'function') {
        for await (const [name, handle] of dirEntries.call(dir)) {
          if (handle.kind !== 'file') continue;
          const voiceId = name.replace(/\.onnx(?:\.json)?$/, '');
          const entry = inv.models[voiceId];
          if (!entry) continue;

          const file = await (handle as FileSystemFileHandle).getFile();
          entry.fileCount += 1;
          entry.bytes += file.size;
          if (name.endsWith('.onnx') && file.size > 1024 * 1024) {
            entry.cached = true;
          }
        }
      }
    } catch {
      // OPFS directory does not exist yet
    }
  }

  // 3. Aggregate totals & query browser quota
  inv.totalCachedBytes = Object.values(inv.models).reduce((sum, m) => sum + m.bytes, 0);

  if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
    try {
      const est = await navigator.storage.estimate();
      inv.browserUsageBytes = est.usage ?? inv.totalCachedBytes;
      inv.quotaBytes = est.quota ?? 0;
    } catch {
      inv.browserUsageBytes = inv.totalCachedBytes;
    }
  }

  return inv;
}

/**
 * Deletes a single downloaded model from either Cache API or OPFS.
 */
export async function deleteSingleCachedModel(modelId: string): Promise<StorageInventory> {
  const opt = findModelOption(modelId);

  if (opt?.store === 'opfs') {
    if (typeof navigator !== 'undefined' && navigator.storage?.getDirectory) {
      try {
        const root = await navigator.storage.getDirectory();
        const dir = await root.getDirectoryHandle(PIPER_OPFS_DIR, { create: false });
        for (const filename of [`${modelId}.onnx`, `${modelId}.onnx.json`]) {
          try {
            await dir.removeEntry(filename);
          } catch {
            // File may not exist
          }
        }
      } catch {
        // Directory may not exist
      }
    }
  } else if (typeof caches !== 'undefined') {
    if (opt?.mtKind === 'webllm') {
      const repoKey = modelId.replace(/-\d+k$/i, '');
      for (const bucketName of WEBLLM_CACHE_NAMES) {
        try {
          const cache = await caches.open(bucketName);
          const requests = await cache.keys();
          await Promise.all(
            requests
              .filter((req) => req.url.includes(repoKey))
              .map((req) => cache.delete(req))
          );
        } catch {
          // Ignore missing bucket
        }
      }
    } else {
      try {
        const cache = await caches.open(TRANSFORMERS_CACHE_NAME);
        const requests = await cache.keys();
        await Promise.all(
          requests
            .filter((req) => req.url.includes(`/${modelId}/`))
            .map((req) => cache.delete(req))
        );
      } catch {
        // Ignore cache delete errors
      }
    }
  }

  return inspectModelCache();
}

/**
 * Clears all downloaded local AI models across Cache API and OPFS.
 */
export async function clearAllCachedModels(): Promise<StorageInventory> {
  if (typeof caches !== 'undefined') {
    try {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter(
            (k) =>
              k === TRANSFORMERS_CACHE_NAME ||
              k.includes('transformers') ||
              k.includes('webllm') ||
              k.includes('onnx') ||
              k.includes('avadub')
          )
          .map((k) => caches.delete(k))
      );
    } catch {
      // Ignore
    }
  }

  if (typeof navigator !== 'undefined' && navigator.storage?.getDirectory) {
    try {
      const root = await navigator.storage.getDirectory();
      for (const dirName of [PIPER_OPFS_DIR, VAD_OPFS_DIR, G2P_OPFS_DIR, SPEAKER_OPFS_DIR]) {
        try {
          await root.removeEntry(dirName, { recursive: true });
        } catch {
          // Directory may not exist
        }
      }
    } catch {
      // Directory may not exist
    }
  }

  return inspectModelCache();
}
