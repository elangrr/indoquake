import { describe, expect, it } from "vitest";
import { buildHeartbeat } from "../src/heartbeat";
import type { FeedState } from "../src/scheduler";

const STARTED = Date.parse("2026-10-28T11:00:00.000Z");
const NOW = Date.parse("2026-10-28T12:00:00.000Z");

function feedState(overrides: Partial<FeedState> & { feed: FeedState["feed"] }): FeedState {
  return {
    intervalMs: 10_000,
    consecutiveFailures: 0,
    lastOkAt: NOW - 5_000,
    lastErrorAt: null,
    lastError: null,
    ...overrides,
  };
}

describe("buildHeartbeat", () => {
  it("preserves BMKG-only heartbeat semantics and populates real event counts", () => {
    const states: FeedState[] = [
      feedState({ feed: "autogempa", lastOkAt: NOW - 4_000 }),
      feedState({ feed: "gempaterkini", intervalMs: 20_000, lastOkAt: NOW - 10_000 }),
      feedState({ feed: "gempadirasakan", intervalMs: 30_000, lastOkAt: NOW - 15_000 }),
    ];
    const hb = buildHeartbeat(
      states,
      { inserted: 3, updated: 1, unchanged: 10 },
      STARTED,
      NOW,
      { autogempa: 1, gempaterkini: 15, gempadirasakan: 15 },
    );
    expect(hb.ok).toBe(true);
    expect(hb.lastSuccessAt).toBe(new Date(NOW - 4_000).toISOString());
    expect(hb.feeds.autogempa?.events).toBe(1);
    expect(hb.feeds.gempaterkini?.events).toBe(15);
    expect(hb.feeds.gempadirasakan?.events).toBe(15);
    expect(hb.feeds.inatews).toBeUndefined();
  });

  it("uses the freshest of autogempa and inatews for lastSuccessAt and stays ok when only secondary feeds fail", () => {
    const states: FeedState[] = [
      feedState({ feed: "autogempa", lastOkAt: NOW - 20_000 }),
      feedState({ feed: "gempaterkini", intervalMs: 20_000, lastOkAt: NOW - 25_000 }),
      feedState({ feed: "gempadirasakan", intervalMs: 30_000, lastOkAt: NOW - 28_000 }),
      feedState({ feed: "inatews", intervalMs: 15_000, lastOkAt: NOW - 2_000 }),
      feedState({ feed: "usgs", intervalMs: 45_000, lastOkAt: NOW - 30_000 }),
      feedState({
        feed: "emsc",
        intervalMs: 45_000,
        consecutiveFailures: 4,
        lastOkAt: null,
        lastErrorAt: NOW - 1_000,
        lastError: "EMSC emsc: HTTP 503",
      }),
      feedState({ feed: "gfz", intervalMs: 60_000, lastOkAt: NOW - 40_000 }),
    ];
    const hb = buildHeartbeat(
      states,
      { inserted: 20, updated: 5, unchanged: 100 },
      STARTED,
      NOW,
      { autogempa: 1, gempaterkini: 15, gempadirasakan: 15, inatews: 30, usgs: 12, emsc: 0, gfz: 8 },
    );

    expect(hb.ok).toBe(true);
    expect(hb.lastSuccessAt).toBe(new Date(NOW - 2_000).toISOString());
    expect(Object.keys(hb.feeds).sort()).toEqual([
      "autogempa",
      "emsc",
      "gempadirasakan",
      "gempaterkini",
      "gfz",
      "inatews",
      "usgs",
    ]);
    expect(hb.feeds.inatews?.events).toBe(30);
    expect(hb.feeds.usgs?.events).toBe(12);
    expect(hb.feeds.gfz?.events).toBe(8);
    expect(hb.feeds.emsc).toMatchObject({ fetched: false, events: 0, error: "EMSC emsc: HTTP 503" });
  });

  it("marks ok=false when a primary BMKG feed hits 3 consecutive failures", () => {
    const states: FeedState[] = [
      feedState({ feed: "autogempa", consecutiveFailures: 3, lastError: "BMKG autogempa: HTTP 503" }),
      feedState({ feed: "inatews", lastOkAt: NOW - 3_000 }),
      feedState({ feed: "usgs", lastOkAt: NOW - 3_000 }),
    ];
    const hb = buildHeartbeat(states, { inserted: 0, updated: 0, unchanged: 0 }, STARTED, NOW);
    expect(hb.ok).toBe(false);
  });
});
