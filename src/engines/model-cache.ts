import { ALL_LOCAL_MODEL_IDS, findModelOption } from '../shared/tiers';
import type { CachedModelInfo, StorageInventory } from '../shared/types';

export const TRANSFORMERS_CACHE_NAME = 'transformers-cache';
export const WEBLLM_CACHE_NAMES = ['webllm/model', 'webllm/config', 'webllm/wasm'] as const;
export const PIPER_OPFS_DIR = 'avadub-piper';
export const VAD_OPFS_DIR = 'avadub-vad';
export const G2P_OPFS_DIR = 'avadub-g2p';

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(0)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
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

  // 1. Scan Transformers.js Cache API entries
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(TRANSFORMERS_CACHE_NAME);
      const requests = await cache.keys();

      for (const req of requests) {
        const matchedId = ALL_LOCAL_MODEL_IDS.find(
          (id) => id.includes('/') && req.url.includes(`/${id}/`)
        );
        if (!matchedId) continue;

        let size = 0;
        try {
          const res = await cache.match(req);
          if (res) {
            const lenHeader = res.headers.get('content-length');
            if (lenHeader && Number(lenHeader) > 0) {
              size = Number(lenHeader);
            } else {
              const blob = await res.clone().blob();
              size = blob.size;
            }
          }
        } catch {
          // Keep size 0 if response unreadable
        }

        const entry = inv.models[matchedId];
        if (entry) {
          entry.fileCount += 1;
          entry.bytes += size;
          // Require at least one substantial ONNX/weight file (> 5 MB) to count as downloaded
          if (entry.bytes > 5 * 1024 * 1024) {
            entry.cached = true;
          }
        }
      }
    } catch {
      // Cache API unavailable in restricted environments
    }

    // 1b. Scan WebLLM sharded WebGPU Cache API entries ('webllm/model', 'webllm/config')
    for (const bucketName of WEBLLM_CACHE_NAMES) {
      try {
        const cache = await caches.open(bucketName);
        const requests = await cache.keys();
        for (const req of requests) {
          const matchedId = ALL_LOCAL_MODEL_IDS.find((id) => {
            if (id.includes('/') || !id.includes('MLC')) return false;
            const repoKey = id.replace(/-\d+k$/i, '');
            return req.url.includes(repoKey);
          });
          if (!matchedId) continue;

          let size = 0;
          try {
            const res = await cache.match(req);
            if (res) {
              const lenHeader = res.headers.get('content-length');
              if (lenHeader && Number(lenHeader) > 0) {
                size = Number(lenHeader);
              } else {
                const blob = await res.clone().blob();
                size = blob.size;
              }
            }
          } catch {
            // Keep size 0 if unreadable
          }

          const entry = inv.models[matchedId];
          if (entry) {
            entry.fileCount += 1;
            entry.bytes += size;
            // WebLLM shards are ~30-50 MB each; > 50 MB confirms weights are cached
            if (entry.bytes > 50 * 1024 * 1024) {
              entry.cached = true;
            }
          }
        }
      } catch {
        // Bucket does not exist yet
      }
    }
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
      for (const dirName of [PIPER_OPFS_DIR, VAD_OPFS_DIR, G2P_OPFS_DIR]) {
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
