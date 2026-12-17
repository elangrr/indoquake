export interface SingleFlightCacheOptions {
  /** Freshness window in milliseconds. */
  ttlMs: number;
  /**
   * Optional stale-while-revalidate window in milliseconds beyond `ttlMs`.
   * When > 0 and an entry is past `ttlMs` but within `ttlMs + staleTtlMs`,
   * `getOrLoad` returns the cached value immediately and refreshes once in the background.
   */
  staleTtlMs?: number;
  /** If true and a refresh fails when an older entry exists, return the last known value. */
  staleIfError?: boolean;
  /** Maximum number of entries retained (LRU eviction). Defaults to 256. */
  maxEntries?: number;
  /** Injectable clock for deterministic testing. Defaults to `Date.now`. */
  now?: () => number;
}

interface CacheEntry<V> {
  value: V;
  storedAt: number;
  freshUntil: number;
  staleUntil: number;
}

/**
 * In-memory bounded TTL cache with in-flight promise coalescing (single-flight) and
 * optional stale-while-revalidate. Prevents thundering herds on expensive SQL aggregations
 * and upstream HTTP feed fetches.
 */
export class SingleFlightCache<K, V> {
  private readonly entries = new Map<K, CacheEntry<V>>();
  private readonly inflight = new Map<K, Promise<V>>();
  private readonly ttlMs: number;
  private readonly staleTtlMs: number;
  private readonly staleIfError: boolean;
  private readonly maxEntries: number;
  private readonly now: () => number;
  private generation = 0;

  constructor(options: SingleFlightCacheOptions) {
    this.ttlMs = Math.max(0, options.ttlMs);
    this.staleTtlMs = Math.max(0, options.staleTtlMs ?? 0);
    this.staleIfError = options.staleIfError ?? false;
    this.maxEntries = Math.max(1, Math.trunc(options.maxEntries ?? 256));
    this.now = options.now ?? Date.now;
  }

  get size(): number {
    return this.entries.size;
  }

  get inflightCount(): number {
    return this.inflight.size;
  }

  /** Returns a fresh cached value, or `undefined` if missing/stale. */
  get(key: K): V | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (this.now() >= entry.freshUntil) return undefined;
    // Refresh LRU order.
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  /** Inspects an entry even if stale (within `staleUntil` or retained for `staleIfError`). */
  peek(key: K): { value: V; fresh: boolean; storedAt: number } | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    const now = this.now();
    if (!this.staleIfError && now >= entry.staleUntil) {
      this.entries.delete(key);
      return undefined;
    }
    return { value: entry.value, fresh: now < entry.freshUntil, storedAt: entry.storedAt };
  }

  /** Inserts or replaces a value with the default (or custom) TTL. */
  set(key: K, value: V, ttlMs = this.ttlMs): void {
    const now = this.now();
    const effectiveTtl = Math.max(0, ttlMs);
    const freshUntil = now + effectiveTtl;
    const staleUntil = freshUntil + this.staleTtlMs;
    if (this.entries.has(key)) {
      this.entries.delete(key);
    }
    this.entries.set(key, { value, storedAt: now, freshUntil, staleUntil });
    while (this.entries.size > this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.entries.delete(oldestKey);
    }
  }

  delete(key: K): boolean {
    this.inflight.delete(key);
    return this.entries.delete(key);
  }

  clear(): void {
    this.generation += 1;
    this.entries.clear();
    this.inflight.clear();
  }

  /**
   * Returns a cached value if fresh, serves stale while triggering one background refresh
   * when within `staleTtlMs`, or coalesces concurrent misses onto a single `loader()` call.
   */
  async getOrLoad(key: K, loader: () => Promise<V>): Promise<V> {
    const now = this.now();
    const entry = this.entries.get(key);

    if (entry && now < entry.freshUntil) {
      this.entries.delete(key);
      this.entries.set(key, entry);
      return entry.value;
    }

    if (entry && now < entry.staleUntil) {
      void this.loadOnce(key, loader).catch(() => undefined);
      return entry.value;
    }

    try {
      return await this.loadOnce(key, loader);
    } catch (error) {
      if (this.staleIfError && entry) {
        return entry.value;
      }
      if (entry && now >= entry.staleUntil) {
        this.entries.delete(key);
      }
      throw error;
    }
  }

  private loadOnce(key: K, loader: () => Promise<V>): Promise<V> {
    const active = this.inflight.get(key);
    if (active) return active;

    const gen = this.generation;
    let raw: Promise<V>;
    try {
      raw = Promise.resolve(loader());
    } catch (error) {
      return Promise.reject(error);
    }

    const promise = raw
      .then((value) => {
        if (this.generation === gen && this.inflight.get(key) === promise) {
          this.set(key, value);
        }
        return value;
      })
      .finally(() => {
        if (this.inflight.get(key) === promise) {
          this.inflight.delete(key);
        }
      });

    this.inflight.set(key, promise);
    return promise;
  }
}
