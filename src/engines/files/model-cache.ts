import { formatBytes } from '../../shared/format';
import { findModelOption, getDownloadableModels } from '../../shared/models/find-model';
import {
  DOWNLOADED_PAIRS,
  FIREFOX_MODEL_CACHE,
  getFirefoxModelId,
} from '../../shared/models/firefox-models';
import type { CachedModelInfo, StorageInventory } from '../../shared/types';
export { formatBytes };

export const TRANSFORMERS_CACHE_NAME = 'transformers-cache';
export const WEBLLM_CACHE_NAMES = ['webllm/model', 'webllm/config', 'webllm/wasm'] as const;
export const PIPER_OPFS_DIR = 'avadub-piper';
export const VAD_OPFS_DIR = 'avadub-vad';
export const G2P_OPFS_DIR = 'avadub-g2p';
export const SPEAKER_OPFS_DIR = 'avadub-speaker';
/** Folders in which every file of a model begins with `<model id>.onnx`. */
const MODEL_OPFS_DIRS = [PIPER_OPFS_DIR, SPEAKER_OPFS_DIR];

/** The model, the settings of a Piper voice, and what the small Persian voices need. */
const MODEL_FILE_ENDINGS = ['.onnx', '.onnx.json', '.onnx.encoder', '.onnx.decoder', '.onnx.words'];

interface CacheMatcher {
  id: string;
  /** Part of the address of every file of the model. */
  needle: string;
}

function getMatchers(kind: 'transformers' | 'webllm'): CacheMatcher[] {
  return getDownloadableModels()
    .filter(({ store }) => store === 'cache-api')
    .flatMap(({ id, mtKind }) => {
      if (mtKind === 'firefox') return [];
      if (mtKind === 'webllm') {
        return kind === 'webllm' ? [{ id, needle: `/${id.replace(/-\d+k$/i, '')}/` }] : [];
      }
      return kind === 'transformers' ? [{ id, needle: `/${id}/` }] : [];
    });
}

const FIREFOX_MATCHERS: CacheMatcher[] = DOWNLOADED_PAIRS.map(({ pair }) => ({
  id: getFirefoxModelId(pair),
  needle: `/models/${pair}/`,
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
  for (const { id, store } of getDownloadableModels()) {
    models[id] = { modelId: id, cached: false, bytes: 0, fileCount: 0, store };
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

  // 1. Scan the browser cache of each engine
  if (typeof caches !== 'undefined') {
    const scanCache = async (
      cacheName: string,
      matchers: CacheMatcher[],
      minBytes: number
    ) => {
      try {
        // Opening a cache would create it, so look first
        if (!(await caches.has(cacheName))) return;
        const cache = await caches.open(cacheName);
        const matched = (await cache.keys()).flatMap((req) => {
          const matcher = matchers.find(({ needle }) => req.url.includes(needle));
          return matcher ? [{ req, modelId: matcher.id }] : [];
        });
        const sizes = await Promise.all(matched.map(({ req }) => measureCacheEntrySize(cache, req)));
        matched.forEach(({ modelId }, i) => {
          const entry = inv.models[modelId];
          entry.fileCount += 1;
          entry.bytes += sizes[i];
          if (entry.bytes > minBytes) entry.cached = true;
        });
      } catch {
        // Cache API unavailable in restricted environments
      }
    };

    await Promise.all([
      scanCache(TRANSFORMERS_CACHE_NAME, getMatchers('transformers'), 5 * 1024 * 1024),
      scanCache(FIREFOX_MODEL_CACHE, FIREFOX_MATCHERS, 10 * 1024 * 1024),
      // Shards are 30 to 50 MB each, so more than 50 MB means the weights are there
      ...WEBLLM_CACHE_NAMES.map((name) => scanCache(name, getMatchers('webllm'), 50 * 1024 * 1024)),
    ]);
  }

  // 2. Scan the OPFS folders of the voices and the speaker model
  if (typeof navigator !== 'undefined' && navigator.storage?.getDirectory) {
    for (const dirName of MODEL_OPFS_DIRS) {
      try {
        const root = await navigator.storage.getDirectory();
        const dir = await root.getDirectoryHandle(dirName, { create: false });
        const dirEntries = (
          dir as unknown as {
            entries?: () => AsyncIterable<[string, FileSystemHandle]>;
          }
        ).entries;
        if (typeof dirEntries !== 'function') continue;

        for await (const [name, handle] of dirEntries.call(dir)) {
          if (handle.kind !== 'file') continue;
          const modelId = name.replace(/\.onnx(?:\..+)?$/, '');
          // A voice that the app no longer offers stays in the list, so it can be deleted
          const entry = (inv.models[modelId] ??= {
            modelId,
            cached: false,
            bytes: 0,
            fileCount: 0,
            store: 'opfs',
          });

          const file = await (handle as FileSystemFileHandle).getFile();
          entry.fileCount += 1;
          entry.bytes += file.size;
          if (name.endsWith('.onnx') && file.size > 1024 * 1024) {
            entry.cached = true;
          }
        }
      } catch {
        // OPFS directory does not exist yet
      }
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

  if (!opt || opt.store === 'opfs') {
    if (typeof navigator !== 'undefined' && navigator.storage?.getDirectory) {
      for (const dirName of MODEL_OPFS_DIRS) {
        try {
          const root = await navigator.storage.getDirectory();
          const dir = await root.getDirectoryHandle(dirName, { create: false });
          for (const filename of MODEL_FILE_ENDINGS.map((ending) => modelId + ending)) {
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
    }
  } else if (typeof caches !== 'undefined') {
    const [cacheNames, matcher] =
      opt?.mtKind === 'webllm'
        ? [WEBLLM_CACHE_NAMES, getMatchers('webllm').find(({ id }) => id === modelId)]
        : opt?.mtKind === 'firefox'
          ? [[FIREFOX_MODEL_CACHE], FIREFOX_MATCHERS.find(({ id }) => id === modelId)]
          : [[TRANSFORMERS_CACHE_NAME], { needle: `/${modelId}/` }];
    if (matcher) {
      for (const cacheName of cacheNames) {
        try {
          const cache = await caches.open(cacheName);
          const requests = await cache.keys();
          await Promise.all(
            requests
              .filter((req) => req.url.includes(matcher.needle))
              .map((req) => cache.delete(req))
          );
        } catch {
          // Ignore a missing cache
        }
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
