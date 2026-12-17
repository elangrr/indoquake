import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NormalizedEarthquake } from "@indoquake/bmkg";
import { fuseNormalizedEvents, type LiveSnapshot } from "@/lib/live-aggregator";
import { GET } from "./route";

const listEarthquakesResponse = vi.hoisted(() => vi.fn());
const getLiveSnapshot = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db", () => ({ getDb: () => ({}) }));
vi.mock("@indoquake/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@indoquake/api")>()),
  listEarthquakesResponse,
}));
vi.mock("@/lib/live-aggregator", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/live-aggregator")>()),
  getLiveSnapshot,
}));

function makeNormalized(overrides: Partial<NormalizedEarthquake>): NormalizedEarthquake {
  return {
    eventKey: "0123456789abcdef",
    feed: "autogempa",
    eventTimeUtc: "2026-12-17T08:00:00.000Z",
    eventTimeWib: "17 Des 2026 15:00:00 WIB",
    latitude: -7.54,
    longitude: 110.44,
    depthKm: 12,
    magnitude: 5.4,
    regionName: "Sleman, DI Yogyakarta",
    potentialText: "Tidak berpotensi tsunami",
    tsunamiPotential: false,
    feltText: "III Yogyakarta",
    feltReports: [{ mmi: "III", place: "Yogyakarta" }],
    shakemapUrl: "https://static.bmkg.go.id/test.mmi.jpg",
    source: "BMKG",
    magType: null,
    externalId: null,
    ...overrides,
  };
}

describe("fuseNormalizedEvents", () => {
  it("prioritizes BMKG over secondary agencies, enriches area polygons, and preserves BMKG tsunami authority", () => {
    const bmkg = makeNormalized({
      eventKey: "aaaaaaaaaaaaaaaa",
      feed: "autogempa",
      source: "BMKG",
      magnitude: 5.4,
      potentialText: "Berpotensi tsunami",
      tsunamiPotential: true,
    });
    const usgs = makeNormalized({
      eventKey: "bbbbbbbbbbbbbbbb",
      feed: "usgs",
      source: "USGS",
      eventTimeUtc: "2026-12-17T08:00:15.000Z",
      latitude: -7.56,
      longitude: 110.46,
      magnitude: 5.6,
      regionName: "Java, Indonesia",
      potentialText: null,
      tsunamiPotential: null,
      feltText: null,
      feltReports: [],
      shakemapUrl: null,
      magType: "mww",
    });
    const emsc = makeNormalized({
      eventKey: "cccccccccccccccc",
      feed: "emsc",
      source: "EMSC",
      eventTimeUtc: "2026-12-17T08:00:10.000Z",
      latitude: -7.52,
      longitude: 110.42,
      magnitude: 5.5,
      regionName: "JAVA, INDONESIA",
      potentialText: null,
      tsunamiPotential: null,
      feltText: null,
      feltReports: [],
      shakemapUrl: null,
    });
    const secondaryOnly = makeNormalized({
      eventKey: "dddddddddddddddd",
      feed: "gfz",
      source: "GFZ",
      eventTimeUtc: "2026-12-17T06:00:00.000Z",
      latitude: -9.6,
      longitude: 110.2,
      depthKm: 35,
      magnitude: 4.8,
      regionName: "South of Java",
      potentialText: "Should never leak",
      tsunamiPotential: true,
      feltText: null,
      feltReports: [],
      shakemapUrl: null,
    });

    const fused = fuseNormalizedEvents([emsc, usgs, bmkg, secondaryOnly], "2026-12-17T08:05:00.000Z");
    expect(fused).toHaveLength(2);

    // Primary event is BMKG confirmed by USGS and EMSC
    expect(fused[0]).toMatchObject({
      eventKey: "aaaaaaaaaaaaaaaa",
      source: "BMKG",
      magnitude: 5.4,
      tsunamiPotential: true,
      potentialText: "Berpotensi tsunami",
      agencies: ["BMKG", "USGS", "EMSC"],
      sourceCount: 3,
      areaKind: "land",
      zone: "WIB",
      magType: "mww",
    });

    // Secondary-only event has tsunamiPotential/potentialText strictly nulled and sea polygon assigned
    expect(fused[1]).toMatchObject({
      eventKey: "dddddddddddddddd",
      source: "GFZ",
      tsunamiPotential: null,
      potentialText: null,
      agencies: ["GFZ"],
      sourceCount: 1,
      areaKind: "sea",
      zone: "WIB",
    });
  });
});

describe("GET /api/v1/earthquakes", () => {
  const origFallback = process.env.INDOQUAKE_LIVE_FALLBACK;

  beforeEach(() => {
    listEarthquakesResponse.mockReset();
    getLiveSnapshot.mockReset();
    delete process.env.INDOQUAKE_LIVE_FALLBACK;
  });

  afterEach(() => {
    if (origFallback === undefined) delete process.env.INDOQUAKE_LIVE_FALLBACK;
    else process.env.INDOQUAKE_LIVE_FALLBACK = origFallback;
  });

  it("validates source and multiSource query parameters", async () => {
    const bad = await GET(new Request("http://localhost/api/v1/earthquakes?source=unknown"));
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: "Parameter tidak valid: source" });
    expect(listEarthquakesResponse).not.toHaveBeenCalled();

    listEarthquakesResponse.mockResolvedValueOnce({ data: [], meta: { count: 0, limit: 100, page: 1, total: 0, totalPages: 1 } });
    const ok = await GET(new Request("http://localhost/api/v1/earthquakes?source=usgs&multiSource=true"));
    expect(ok.status).toBe(200);
    expect(listEarthquakesResponse).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ source: "USGS", multiSource: true }),
    );
  });

  it("answers 503 when DB fails in test mode (fallback disabled by default in tests)", async () => {
    listEarthquakesResponse.mockRejectedValueOnce(new Error("ECONNREFUSED"));
    const res = await GET(new Request("http://localhost/api/v1/earthquakes"));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "Data belum bisa dimuat" });
    expect(getLiveSnapshot).not.toHaveBeenCalled();
  });

  it("falls back to live multi-source snapshot when DB fails and fallback is explicitly enabled", async () => {
    process.env.INDOQUAKE_LIVE_FALLBACK = "on";
    listEarthquakesResponse.mockRejectedValueOnce(new Error("DATABASE_URL belum diset"));
    const fused = fuseNormalizedEvents([
      makeNormalized({ eventKey: "aaaaaaaaaaaaaaaa", feed: "autogempa", source: "BMKG" }),
      makeNormalized({
        eventKey: "bbbbbbbbbbbbbbbb",
        feed: "usgs",
        source: "USGS",
        eventTimeUtc: "2026-12-17T08:00:05.000Z",
        potentialText: null,
        tsunamiPotential: null,
      }),
    ]);
    getLiveSnapshot.mockResolvedValueOnce({
      fetchedAt: "2026-12-17T08:05:00.000Z",
      events: fused,
      feeds: {} as LiveSnapshot["feeds"],
      okFeedCount: 2,
    });

    const res = await GET(new Request("http://localhost/api/v1/earthquakes?multiSource=true&limit=10"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).toHaveLength(1);
    expect(body.data[0].agencies).toEqual(["BMKG", "USGS"]);
    expect(body.meta).toEqual({ count: 1, limit: 10, page: 1, total: 1, totalPages: 1 });
  });
});
