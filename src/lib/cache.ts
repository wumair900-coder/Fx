type CacheEntry<T> = {
  value: T;
  storedAt: number;
  expiresAt: number;
};

const store = globalThis as unknown as {
  mexcCache?: Map<string, CacheEntry<unknown>>;
  mexcInflight?: Map<string, Promise<unknown>>;
};

function cacheMap() {
  store.mexcCache ??= new Map();
  return store.mexcCache;
}

function inflightMap() {
  store.mexcInflight ??= new Map();
  return store.mexcInflight;
}

export function readCache<T>(key: string): { value: T; storedAt: number; fresh: boolean } | null {
  const hit = cacheMap().get(key) as CacheEntry<T> | undefined;
  if (!hit) return null;
  return { value: hit.value, storedAt: hit.storedAt, fresh: Date.now() < hit.expiresAt };
}

export function writeCache<T>(key: string, value: T, ttlMs: number) {
  cacheMap().set(key, {
    value,
    storedAt: Date.now(),
    expiresAt: Date.now() + ttlMs,
  });
}

export async function withInflight<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const pending = inflightMap().get(key) as Promise<T> | undefined;
  if (pending) return pending;
  const task = fn().finally(() => {
    inflightMap().delete(key);
  });
  inflightMap().set(key, task);
  return task;
}

export async function mapLimit<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  async function run() {
    while (next < items.length) {
      const index = next++;
      results[index] = await worker(items[index], index);
    }
  }
  const runners = Array.from({ length: Math.min(limit, items.length) }, () => run());
  await Promise.all(runners);
  return results;
}
