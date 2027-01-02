type Entry<T> = { value: T; expiresAt: number };

const state = globalThis as unknown as { umairFxHotCache?: Map<string, Entry<unknown>> };

function cacheMap() {
  state.umairFxHotCache ??= new Map();
  return state.umairFxHotCache;
}

export function readHotCache<T>(key: string): T | null {
  const hit = cacheMap().get(key) as Entry<T> | undefined;
  if (!hit) return null;
  if (Date.now() >= hit.expiresAt) {
    cacheMap().delete(key);
    return null;
  }
  return hit.value;
}

export function writeHotCache<T>(key: string, value: T, ttlMs: number) {
  cacheMap().set(key, { value, expiresAt: Date.now() + ttlMs });
}

export function clearHotCache(prefix?: string) {
  if (!prefix) {
    cacheMap().clear();
    return;
  }
  for (const key of cacheMap().keys()) {
    if (key.startsWith(prefix)) cacheMap().delete(key);
  }
}

export async function cachedRead<T>(key: string, ttlMs: number, loader: () => Promise<T>): Promise<T> {
  const hit = readHotCache<T>(key);
  if (hit != null) return hit;
  const value = await loader();
  writeHotCache(key, value, ttlMs);
  return value;
}
