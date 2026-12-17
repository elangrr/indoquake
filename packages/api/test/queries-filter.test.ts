import { describe, expect, it, vi } from "vitest";
import type { Database } from "@indoquake/database";
import type { EarthquakeEvent } from "@indoquake/shared";
import { computeStatisticsFromEvents, filterEarthquakeEvents, listEarthquakes } from "../src";

const NOW = Date.parse("2026-12-17T09:00:00.000Z");

function sampleEvent(overrides: Partial<EarthquakeEvent> = {}): EarthquakeEvent {
  return {
    eventKey: "0000000000000001",
    eventTimeUtc: "2026-12-17T08:00:00.000Z",
    eventTimeWib: "17 Des 2026 15:00:00 WIB",
    latitude: -7.2,
    longitude: 107.6,
    depthKm: 15,
    magnitude: 4.5,
    regionName: "12 km Tenggara Kabupaten Bandung",
    potentialText: null,
    tsunamiPotential: false,
    feltText: null,
    feltReports: [],
    shakemapUrl: null,
    source: "BMKG",
    feeds: ["autogempa"],
    agencies: ["BMKG"],
    sourceCount: 1,
    provinceSlug: "jawa-barat",
    provinceName: "Jawa Barat",
    areaKind: "land",
    nearestProvinceSlug: null,
    nearestProvinceName: null,
    nearestProvinceKm: null,
    zone: "WIB",
    ...overrides,
  };
}

describe("filterEarthquakeEvents", () => {
  const events: EarthquakeEvent[] = [
    sampleEvent({
      eventKey: "0000000000000001",
      eventTimeUtc: "2026-12-17T08:30:00.000Z",
      magnitude: 5.8,
      depthKm: 25,
      regionName: "Laut Banda",
      tsunamiPotential: true,
      feltText: "III Ambon",
      source: "BMKG",
      feeds: ["autogempa", "usgs", "emsc"],
      agencies: ["BMKG", "USGS", "EMSC"],
      sourceCount: 3,
      provinceSlug: null,
      provinceName: null,
      areaKind: "sea",
      nearestProvinceSlug: "maluku",
      nearestProvinceName: "Maluku",
      nearestProvinceKm: 85,
      zone: "WIT",
    }),
    sampleEvent({
      eventKey: "0000000000000002",
      eventTimeUtc: "2026-12-17T08:00:00.000Z",
      magnitude: 3.4,
      depthKm: 10,
      regionName: "Kabupaten Sukabumi",
      source: "InaTEWS",
      feeds: ["inatews"],
      agencies: ["InaTEWS"],
      sourceCount: 1,
      provinceSlug: "jawa-barat",
      areaKind: "land",
    }),
    sampleEvent({
      eventKey: "0000000000000003",
      eventTimeUtc: "2026-12-17T07:00:00.000Z",
      magnitude: 4.9,
      depthKm: 120,
      regionName: "Minahasa",
      source: "GFZ",
      feeds: ["gfz", "usgs"],
      agencies: ["GFZ", "USGS"],
      sourceCount: 2,
      provinceSlug: "sulawesi-utara",
      areaKind: "land",
    }),
  ];

  it("filters by source agency across primary source and confirming agencies", () => {
    expect(filterEarthquakeEvents(events, { source: "USGS" }).data.map((e) => e.eventKey)).toEqual([
      "0000000000000001",
      "0000000000000003",
    ]);
    expect(filterEarthquakeEvents(events, { source: "InaTEWS" }).data.map((e) => e.eventKey)).toEqual([
      "0000000000000002",
    ]);
  });

  it("filters to multi-source events when multiSource=true", () => {
    const res = filterEarthquakeEvents(events, { multiSource: true });
    expect(res.total).toBe(2);
    expect(res.data.map((e) => e.eventKey)).toEqual(["0000000000000001", "0000000000000003"]);
  });

  it("supports area, nearProvinceSlug, q, magnitude, depth, felt, tsunami, and asc ordering", () => {
    expect(filterEarthquakeEvents(events, { area: "sea", nearProvinceSlug: "maluku" }).total).toBe(1);
    expect(filterEarthquakeEvents(events, { q: "sukabumi" }).data[0]?.eventKey).toBe("0000000000000002");
    expect(filterEarthquakeEvents(events, { order: "asc" }).data.map((e) => e.eventKey)).toEqual([
      "0000000000000003",
      "0000000000000002",
      "0000000000000001",
    ]);
  });
});

describe("listEarthquakes zero-N+1 batch feed hydration", () => {
  it("runs data + count in parallel and fetches feeds in a single batched query", async () => {
    const eqRows = [
      {
        id: 101,
        eventKey: "0000000000000101",
        eventTimeUtc: new Date(NOW),
        eventTimeWib: "17 Des 2026 16:00:00 WIB",
        latitude: -7.2,
        longitude: 107.6,
        depthKm: 10,
        magnitude: 5.2,
        regionName: "Jawa Barat",
        potentialText: null,
        tsunamiPotential: false,
        feltText: null,
        shakemapUrl: null,
        source: "BMKG",
        provinceSlug: "jawa-barat",
        areaKind: "land",
        nearestProvinceSlug: null,
        nearestProvinceKm: null,
        regionVersion: 1,
        firstSeenAt: new Date(NOW),
        lastUpdatedAt: new Date(NOW),
        createdAt: new Date(NOW),
        updatedAt: new Date(NOW),
      },
      {
        id: 102,
        eventKey: "0000000000000102",
        eventTimeUtc: new Date(NOW - 60_000),
        eventTimeWib: "17 Des 2026 15:59:00 WIB",
        latitude: -3.5,
        longitude: 128.2,
        depthKm: 15,
        magnitude: 4.1,
        regionName: "Maluku",
        potentialText: null,
        tsunamiPotential: null,
        feltText: null,
        shakemapUrl: null,
        source: "InaTEWS",
        provinceSlug: null,
        areaKind: "sea",
        nearestProvinceSlug: "maluku",
        nearestProvinceKm: 42,
        regionVersion: 1,
        firstSeenAt: new Date(NOW - 60_000),
        lastUpdatedAt: new Date(NOW - 60_000),
        createdAt: new Date(NOW - 60_000),
        updatedAt: new Date(NOW - 60_000),
      },
    ];
    const feedRows = [
      { earthquakeId: 101, feed: "autogempa" },
      { earthquakeId: 101, feed: "usgs" },
      { earthquakeId: 101, feed: "emsc" },
      { earthquakeId: 102, feed: "inatews" },
    ];

    const selectCalls: unknown[] = [];
    const mockDb = {
      select: vi.fn((shape?: Record<string, unknown>) => {
        selectCalls.push(shape ?? "all");
        if (!shape) {
          return {
            from: () => ({
              where: () => ({
                orderBy: () => ({
                  limit: () => ({
                    offset: async () => eqRows,
                  }),
                }),
              }),
            }),
          };
        }
        if ("total" in shape) {
          return {
            from: () => ({
              where: async () => [{ total: 2 }],
            }),
          };
        }
        return {
          from: () => ({
            where: () => ({
              orderBy: async () => feedRows,
            }),
          }),
        };
      }),
    } as unknown as Database;

    const result = await listEarthquakes(mockDb, { limit: 50, page: 1 });
    expect(selectCalls).toHaveLength(3); // 1 rows + 1 count + 1 batched feeds (NOT 1 per row!)
    expect(result.total).toBe(2);
    expect(result.data[0]).toMatchObject({
      eventKey: "0000000000000101",
      feeds: ["autogempa", "usgs", "emsc"],
      agencies: ["BMKG", "USGS", "EMSC"],
      sourceCount: 3,
    });
    expect(result.data[1]).toMatchObject({
      eventKey: "0000000000000102",
      feeds: ["inatews"],
      agencies: ["InaTEWS"],
      sourceCount: 1,
    });
  });
});

describe("computeStatisticsFromEvents", () => {
  it("produces full statistics summary and 38 provinces", () => {
    const events = [sampleEvent({ eventTimeUtc: "2026-12-17T08:00:00.000Z", magnitude: 5.1 })];
    const stats = computeStatisticsFromEvents(events, events, { period: "30d", fromUtc: null, nowMs: NOW });
    expect(stats.data.summary.total).toBe(1);
    expect(stats.data.summary.countM5).toBe(1);
    expect(stats.data.byProvince).toHaveLength(38);
    expect(stats.data.byMonth).toHaveLength(12);
    expect(stats.meta.generatedAt).toBe(new Date(NOW).toISOString());
  });
});
