import { describe, expect, it, vi } from "vitest";
import { SingleFlightCache } from "../src/cache";

describe("SingleFlightCache", () => {
  it("coalesces concurrent misses onto a single loader execution", async () => {
    let now = 1_000;
    const cache = new SingleFlightCache<string, number>({ ttlMs: 10_000, now: () => now });
    let release!: (value: number) => void;
    const loader = vi.fn(
      () =>
        new Promise<number>((resolve) => {
          release = resolve;
        }),
    );

    const p1 = cache.getOrLoad("stats", loader);
    const p2 = cache.getOrLoad("stats", loader);
    const p3 = cache.getOrLoad("stats", loader);

    expect(loader).toHaveBeenCalledTimes(1);
    expect(cache.inflightCount).toBe(1);

    release(42);
    expect(await Promise.all([p1, p2, p3])).toEqual([42, 42, 42]);
    expect(cache.inflightCount).toBe(0);
    expect(cache.get("stats")).toBe(42);

    // Cached within TTL
    now += 5_000;
    expect(await cache.getOrLoad("stats", loader)).toBe(42);
    expect(loader).toHaveBeenCalledTimes(1);

    // Expired after TTL
    now += 6_000;
    const nextLoader = vi.fn(async () => 99);
    expect(await cache.getOrLoad("stats", nextLoader)).toBe(99);
    expect(nextLoader).toHaveBeenCalledTimes(1);
  });

  it("evicts least recently used entries beyond maxEntries", () => {
    const cache = new SingleFlightCache<string, number>({ ttlMs: 10_000, maxEntries: 2, now: () => 0 });
    cache.set("a", 1);
    cache.set("b", 2);
    // Touch "a" so "b" becomes LRU
    expect(cache.get("a")).toBe(1);
    cache.set("c", 3);
    expect(cache.size).toBe(2);
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("a")).toBe(1);
    expect(cache.get("c")).toBe(3);
  });

  it("does not cache rejected promises and cleans up inflight state", async () => {
    const cache = new SingleFlightCache<string, string>({ ttlMs: 10_000, now: () => 0 });
    const failing = vi.fn(async () => {
      throw new Error("boom");
    });

    await expect(Promise.all([cache.getOrLoad("k", failing), cache.getOrLoad("k", failing)])).rejects.toThrow("boom");
    expect(failing).toHaveBeenCalledTimes(1);
    expect(cache.inflightCount).toBe(0);
    expect(cache.get("k")).toBeUndefined();

    const recovering = vi.fn(async () => "ok");
    expect(await cache.getOrLoad("k", recovering)).toBe("ok");
  });

  it("handles synchronous throws in loader without poisoning inflight", async () => {
    const cache = new SingleFlightCache<string, string>({ ttlMs: 10_000, now: () => 0 });
    await expect(
      cache.getOrLoad("sync", () => {
        throw new Error("sync boom");
      }),
    ).rejects.toThrow("sync boom");
    expect(cache.inflightCount).toBe(0);
    expect(await cache.getOrLoad("sync", async () => "recovered")).toBe("recovered");
  });

  it("serves stale while revalidating in the background within staleTtlMs", async () => {
    let now = 0;
    const cache = new SingleFlightCache<string, string>({
      ttlMs: 1_000,
      staleTtlMs: 5_000,
      now: () => now,
    });
    cache.set("live", "v1");

    now = 1_500; // stale but within staleUntil (6_000)
    let resolveRefresh!: (value: string) => void;
    const refresh = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveRefresh = resolve;
        }),
    );

    const immediate1 = await cache.getOrLoad("live", refresh);
    const immediate2 = await cache.getOrLoad("live", refresh);
    expect(immediate1).toBe("v1");
    expect(immediate2).toBe("v1");
    expect(refresh).toHaveBeenCalledTimes(1);

    resolveRefresh("v2");
    await Promise.resolve();
    await Promise.resolve();
    expect(cache.get("live")).toBe("v2");
  });

  it("returns stale entry on loader error when staleIfError is enabled", async () => {
    let now = 0;
    const cache = new SingleFlightCache<string, string>({
      ttlMs: 1_000,
      staleTtlMs: 0,
      staleIfError: true,
      now: () => now,
    });
    cache.set("feed", "cached");
    now = 10_000;
    const result = await cache.getOrLoad("feed", async () => {
      throw new Error("upstream timeout");
    });
    expect(result).toBe("cached");
  });

  it("ignores stale inflight results after clear()", async () => {
    const cache = new SingleFlightCache<string, string>({ ttlMs: 10_000, now: () => 0 });
    let resolveLoad!: (value: string) => void;
    const p = cache.getOrLoad(
      "x",
      () =>
        new Promise<string>((resolve) => {
          resolveLoad = resolve;
        }),
    );
    cache.clear();
    resolveLoad("old");
    expect(await p).toBe("old");
    expect(cache.get("x")).toBeUndefined();
  });
});
