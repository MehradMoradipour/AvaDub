/** Model files that the engines keep in the private folder of the extension. */

export async function readOpfsFile(folder: string, name: string): Promise<ArrayBuffer | null> {
  try {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle(folder);
    const file = await (await dir.getFileHandle(name)).getFile();
    return file.size > 0 ? await file.arrayBuffer() : null;
  } catch {
    // Not downloaded yet
    return null;
  }
}

export async function writeOpfsFile(
  folder: string,
  name: string,
  data: ArrayBuffer
): Promise<void> {
  try {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle(folder, { create: true });
    const writable = await (await dir.getFileHandle(name, { create: true })).createWritable();
    await writable.write(data);
    await writable.close();
  } catch {
    // The model still works from memory when there is no room to keep it
  }
}

export async function fetchWithProgress(
  url: string,
  onProgress?: (loaded: number, total: number) => void
): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url} (${res.status})`);
  }
  const total = Number(res.headers.get('Content-Length') ?? 0);
  const reader = res.body?.getReader();
  if (!reader) {
    return await res.arrayBuffer();
  }

  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    onProgress?.(loaded, total);
  }

  const merged = new Uint8Array(loaded);
  let pos = 0;
  for (const chunk of chunks) {
    merged.set(chunk, pos);
    pos += chunk.byteLength;
  }
  return merged.buffer;
}

/** The kept file, or a download that is kept for the next time. */
export async function loadModelFile(
  folder: string,
  name: string,
  url: string,
  onProgress?: (loaded: number, total: number) => void
): Promise<ArrayBuffer> {
  const kept = await readOpfsFile(folder, name);
  if (kept) return kept;
  const data = await fetchWithProgress(url, onProgress);
  await writeOpfsFile(folder, name, data);
  return data;
}
