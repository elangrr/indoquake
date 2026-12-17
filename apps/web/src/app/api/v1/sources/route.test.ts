import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SourcesStatusResponse } from "@indoquake/shared";
import { buildSourcesStatus, type LiveSnapshot, type LiveVolcanoSnapshot } from "@/lib/live-aggregator";
import { GET } from "./route";

const SAMPLE_SOURCES: SourcesStatusResponse = buildSourcesStatus({
  mode: "live-fallback",
  worker: null,
  liveSnapshot: {
    fetchedAt: "2026-12-17T09:00:00.000Z",
    okFeedCount: 7,
    events: [],
    feeds: {
      autogempa: { feed: "autogempa", agency: "BMKG", ok: true, latencyMs: 110, events: 1, lastOkAt: "2026-12-17T09:00:00.000Z", lastErrorAt: null, error: null },
      gempaterkini: { feed: "gempaterkini", agency: "BMKG", ok: true, latencyMs: 130, events: 15, lastOkAt: "2026-12-17T09:00:00.000Z", lastErrorAt: null, error: null },
      gempadirasakan: { feed: "gempadirasakan", agency: "BMKG", ok: true, latencyMs: 120, events: 15, lastOkAt: "2026-12-17T09:00:00.000Z", lastErrorAt: null, error: null },
      inatews: { feed: "inatews", agency: "InaTEWS", ok: true, latencyMs: 90, events: 30, lastOkAt: "2026-12-17T09:00:00.000Z", lastErrorAt: null, error: null },
      usgs: { feed: "usgs", agency: "USGS", ok: true, latencyMs: 240, events: 25, lastOkAt: "2026-12-17T09:00:00.000Z", lastErrorAt: null, error: null },
      gfz: { feed: "gfz", agency: "GFZ", ok: true, latencyMs: 310, events: 20, lastOkAt: "2026-12-17T09:00:00.000Z", lastErrorAt: null, error: null },
      emsc: { feed: "emsc", agency: "EMSC", ok: true, latencyMs: 220, events: 25, lastOkAt: "2026-12-17T09:00:00.000Z", lastErrorAt: null, error: null },
    },
  } satisfies LiveSnapshot,
  liveVolcanoes: {
    latencyMs: 150,
    lastOkAt: "2026-12-17T09:00:00.000Z",
    lastErrorAt: null,
    result: {
      live: true,
      updatedAt: "2026-12-17T09:00:00.000Z",
      counts: { awas: 0, siaga: 3, waspada: 24, normal: 42 },
      volcanoes: new Array(69).fill(null) as LiveVolcanoSnapshot["result"]["volcanoes"],
      source: "PVMBG / MAGMA Indonesia",
      error: null,
    },
  },
  totalEvents: 78,
  multiSourceEvents: 19,
  nowMs: Date.parse("2026-12-17T09:00:05.000Z"),
});

const getSourcesStatus = vi.hoisted(() => vi.fn(async () => SAMPLE_SOURCES));

vi.mock("@/lib/queries", () => ({
  getSourcesStatus,
}));

describe("GET /api/v1/sources", () => {
  beforeEach(() => getSourcesStatus.mockClear());

  it("returns telemetry for all 6 agencies with strict BMKG-only tsunamiAuthority", async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    const body = (await response.json()) as SourcesStatusResponse;
    expect(body.mode).toBe("live-fallback");
    expect(body.sources.map((s) => s.id)).toEqual([
      "bmkg-tews",
      "bmkg-inatews",
      "usgs",
      "gfz",
      "emsc",
      "pvmbg-magma",
    ]);
    expect(body.sources.filter((s) => s.tsunamiAuthority).map((s) => s.agency)).toEqual([
      "BMKG",
      "InaTEWS",
    ]);
    expect(body.summary).toEqual({
      totalSources: 6,
      healthySources: 6,
      totalEvents: 78,
      multiSourceEvents: 19,
    });
  });

  it("returns 503 with generic Indonesian error if status load fails", async () => {
    getSourcesStatus.mockRejectedValueOnce(new Error("internal stack"));
    const response = await GET();
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body).toEqual({ error: "Status sumber belum bisa dimuat" });
  });
});
