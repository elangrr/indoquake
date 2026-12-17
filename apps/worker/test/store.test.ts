import pino from "pino";
import { describe, expect, it } from "vitest";
import {
  earthquakeFeeds,
  earthquakes,
  earthquakeUpdates,
  eventLog,
  type Database,
  type EarthquakeRow,
} from "@indoquake/database";
import type { NormalizedEarthquake } from "@indoquake/bmkg";
import type { EarthquakeEvent, EarthquakeStreamPayload } from "@indoquake/shared";
import { handleEmscWsMessage } from "../src/emsc-ws";
import { createFeedPoller } from "../src/ingest";
import { deriveAgencies, upsertEarthquake } from "../src/store";

const silentLogger = pino({ level: "silent" });

const NOW = Date.parse("2026-10-28T12:00:00.000Z");

interface FeedRecord {
  earthquakeId: number;
  feed: string;
}

interface UpdateRecord {
  earthquakeId: number;
  field: string;
  oldValue: string | null;
  newValue: string | null;
}

interface LogRecord {
  id: number;
  eventKey: string;
  type: "new" | "updated";
  payload: unknown;
}

/**
 * In-memory mock Drizzle Database implementing the exact query chains used by `upsertEarthquake`.
 * Allows fast, deterministic unit tests of cross-source dedup, authority-ranked merging,
 * tsunami safety, and feed/agency hydration without Docker.
 */
function createMockStoreDb() {
  let nextEqId = 1;
  let nextLogId = 1;
  const rows: EarthquakeRow[] = [];
  const feeds: FeedRecord[] = [];
  const updates: UpdateRecord[] = [];
  const logs: LogRecord[] = [];
  let eqUpdateCalls = 0;

  const tx = {
    execute: async () => [],
    select: (fields?: Record<string, unknown>) => ({
      from: (table: unknown) => ({
        where: async () => {
          if (table === earthquakes) {
            return rows.map((row) => ({ ...row }));
          }
          if (table === earthquakeFeeds && fields && "feed" in fields) {
            // Return feeds for the matched earthquake (tests inspect 1-2 rows; filter by last matched or all)
            // Note: attach earthquakeId filter below via single-row or multi-row lookup
            return feeds.map((f) => ({ feed: f.feed, earthquakeId: f.earthquakeId }));
          }
          return [];
        },
      }),
    }),
    insert: (table: unknown) => ({
      values: (value: unknown) => {
        if (table === earthquakes) {
          const data = value as Record<string, unknown>;
          return {
            onConflictDoNothing: () => ({
              returning: async () => {
                if (rows.some((r) => r.eventKey === data.eventKey)) return [];
                const nowDate = new Date(NOW);
                const created: EarthquakeRow = {
                  id: nextEqId++,
                  eventKey: data.eventKey as string,
                  eventTimeUtc: data.eventTimeUtc as Date,
                  eventTimeWib: data.eventTimeWib as string,
                  latitude: data.latitude as number,
                  longitude: data.longitude as number,
                  depthKm: data.depthKm as number,
                  magnitude: data.magnitude as number,
                  regionName: data.regionName as string,
                  potentialText: (data.potentialText as string | null) ?? null,
                  tsunamiPotential: (data.tsunamiPotential as boolean | null) ?? null,
                  feltText: (data.feltText as string | null) ?? null,
                  shakemapUrl: (data.shakemapUrl as string | null) ?? null,
                  source: (data.source as string) ?? "BMKG",
                  provinceSlug: (data.provinceSlug as string | null) ?? null,
                  areaKind: (data.areaKind as string | null) ?? null,
                  nearestProvinceSlug: (data.nearestProvinceSlug as string | null) ?? null,
                  nearestProvinceKm: (data.nearestProvinceKm as number | null) ?? null,
                  regionVersion: (data.regionVersion as number) ?? 1,
                  firstSeenAt: nowDate,
                  lastUpdatedAt: nowDate,
                  createdAt: nowDate,
                  updatedAt: nowDate,
                };
                rows.push(created);
                return [{ ...created }];
              },
            }),
          };
        }
        if (table === earthquakeFeeds) {
          const rec = value as FeedRecord;
          return {
            onConflictDoUpdate: async () => {
              if (!feeds.some((f) => f.earthquakeId === rec.earthquakeId && f.feed === rec.feed)) {
                feeds.push({ earthquakeId: rec.earthquakeId, feed: rec.feed });
              }
            },
          };
        }
        if (table === earthquakeUpdates) {
          const batch = value as UpdateRecord[];
          updates.push(...batch);
          return Promise.resolve();
        }
        if (table === eventLog) {
          const rec = value as Omit<LogRecord, "id">;
          return {
            returning: async () => {
              const id = nextLogId++;
              logs.push({ id, ...rec });
              return [{ id }];
            },
          };
        }
        throw new Error("Unexpected insert table");
      },
    }),
    update: (table: unknown) => ({
      set: (patch: Record<string, unknown>) => ({
        where: () => ({
          returning: async () => {
            if (table !== earthquakes) throw new Error("Unexpected update table");
            eqUpdateCalls += 1;
            const target = rows[0];
            if (!target) return [];
            Object.assign(target, patch);
            return [{ ...target }];
          },
        }),
      }),
    }),
  };

  const db = {
    transaction: async <T>(fn: (t: typeof tx) => Promise<T>): Promise<T> => fn(tx),
  } as unknown as Database;

  return {
    db,
    rows,
    feeds,
    updates,
    logs,
    getEqUpdateCalls: () => eqUpdateCalls,
  };
}

function makeEvent(overrides: Partial<NormalizedEarthquake> = {}): NormalizedEarthquake {
  return {
    eventKey: "aaaaaaaaaaaaaaaa",
    feed: "autogempa",
    eventTimeUtc: "2026-10-28T11:55:00.000Z",
    eventTimeWib: "28 Okt 2026 18:55:00 WIB",
    latitude: -7.22,
    longitude: 107.62,
    depthKm: 12,
    magnitude: 5.4,
    regionName: "25 km Tenggara Kab. Bandung",
    potentialText: "Tidak berpotensi tsunami",
    tsunamiPotential: false,
    feltText: "III Bandung",
    feltReports: [{ mmi: "III", place: "Bandung" }],
    shakemapUrl: "https://static.bmkg.go.id/20261028.mmi.jpg",
    source: "BMKG",
    ...overrides,
  };
}

describe("deriveAgencies", () => {
  it("deduplicates multiple BMKG feeds into one agency and ranks by authority", () => {
    expect(deriveAgencies(["emsc", "autogempa", "gempaterkini", "usgs", "inatews"], "BMKG")).toEqual([
      "BMKG",
      "InaTEWS",
      "USGS",
      "EMSC",
    ]);
  });
});

describe("upsertEarthquake authority-ranked multi-source fusion", () => {
  it("USGS first -> BMKG upgrades source, parameters, tsunami status, and hydrates multi-source badges", async () => {
    const mock = createMockStoreDb();

    // Even if a secondary source anomalously sets tsunami flags, store strips them on insert.
    const usgsEvent = makeEvent({
      eventKey: "1111111111111111",
      feed: "usgs",
      source: "USGS",
      eventTimeUtc: "2026-10-28T11:55:00.000Z",
      latitude: -7.30,
      longitude: 107.70,
      depthKm: 35,
      magnitude: 5.0,
      regionName: "32 km SE of Bandung, Indonesia",
      potentialText: "Should be stripped",
      tsunamiPotential: true,
      feltText: null,
      feltReports: [],
      shakemapUrl: null,
    });
    const first = await upsertEarthquake(mock.db, usgsEvent, { now: NOW });
    expect(first.result).toBe("inserted");
    expect(first.event.source).toBe("USGS");
    expect(first.event.tsunamiPotential).toBeNull();
    expect(first.event.potentialText).toBeNull();
    expect(first.event.feeds).toEqual(["usgs"]);
    expect(first.event.agencies).toEqual(["USGS"]);
    expect(first.event.sourceCount).toBe(1);
    expect(first.payload?.type).toBe("earthquake:new");

    // Official BMKG arrives 40 s later and ~12 km away (within cross-source 90 s / 85 km window).
    const bmkgEvent = makeEvent({
      eventKey: "2222222222222222",
      feed: "autogempa",
      source: "BMKG",
      eventTimeUtc: "2026-10-28T11:55:40.000Z",
      latitude: -7.22,
      longitude: 107.62,
      depthKm: 12,
      magnitude: 5.5,
      regionName: "25 km Tenggara Kab. Bandung",
      potentialText: "Tidak berpotensi tsunami",
      tsunamiPotential: false,
    });
    const second = await upsertEarthquake(mock.db, bmkgEvent, { now: NOW + 10_000 });
    expect(second.result).toBe("updated");
    expect(second.merge?.storedKey).toBe("1111111111111111");
    expect(second.event.eventKey).toBe("1111111111111111");
    expect(second.event.source).toBe("BMKG");
    expect(second.event.magnitude).toBe(5.5);
    expect(second.event.depthKm).toBe(12);
    expect(second.event.regionName).toBe("25 km Tenggara Kab. Bandung");
    expect(second.event.potentialText).toBe("Tidak berpotensi tsunami");
    expect(second.event.tsunamiPotential).toBe(false);
    expect(second.event.feeds).toEqual(["usgs", "autogempa"]);
    expect(second.event.agencies).toEqual(["BMKG", "USGS"]);
    expect(second.event.sourceCount).toBe(2);
    expect(second.notify).toBe(true); // magnitude jumped +0.5
    expect(second.payload?.type).toBe("earthquake:updated");
    expect(second.payload?.event.sourceCount).toBe(2);
    expect(mock.updates.map((u) => u.field)).toContain("source");
    expect(mock.updates.map((u) => u.field)).toContain("magnitude");
    expect(mock.rows).toHaveLength(1);
  });

  it("BMKG first -> EMSC only records confirming feed, never overwrites BMKG or tsunami, and emits lightweight SSE with notify=false", async () => {
    const mock = createMockStoreDb();

    const bmkgEvent = makeEvent({
      eventKey: "3333333333333333",
      feed: "autogempa",
      source: "BMKG",
      eventTimeUtc: "2026-10-28T11:55:00.000Z",
      latitude: -7.74,
      longitude: 106.55,
      depthKm: 15,
      magnitude: 6.1,
      regionName: "83 km selatan Kab. Sukabumi",
      potentialText: "Berpotensi tsunami, peringatan dini dari BMKG",
      tsunamiPotential: true,
      feltText: "IV Sukabumi",
      shakemapUrl: "https://static.bmkg.go.id/tsunami.mmi.jpg",
    });
    const first = await upsertEarthquake(mock.db, bmkgEvent, { now: NOW });
    expect(first.result).toBe("inserted");
    expect(first.event.tsunamiPotential).toBe(true);

    // EMSC arrives 75 s later (outside 60 s same-agency window, inside 90 s cross-source window!)
    const emscEvent = makeEvent({
      eventKey: "4444444444444444",
      feed: "emsc",
      source: "EMSC",
      eventTimeUtc: "2026-10-28T11:56:15.000Z",
      latitude: -7.95,
      longitude: 106.75,
      depthKm: 28,
      magnitude: 5.7,
      regionName: "JAVA, INDONESIA",
      potentialText: "Tidak berpotensi tsunami",
      tsunamiPotential: false,
      feltText: null,
      feltReports: [],
      shakemapUrl: null,
    });
    const confirmed = await upsertEarthquake(mock.db, emscEvent, { now: NOW + 30_000 });

    // Authoritative BMKG row was NEVER updated in SQL and zero parameter revisions were logged
    expect(mock.getEqUpdateCalls()).toBe(0);
    expect(mock.updates).toEqual([]);
    expect(confirmed.changes).toEqual([]);
    expect(confirmed.notify).toBe(false);
    expect(confirmed.result).toBe("updated");
    expect(confirmed.event.source).toBe("BMKG");
    expect(confirmed.event.magnitude).toBe(6.1);
    expect(confirmed.event.depthKm).toBe(15);
    expect(confirmed.event.regionName).toBe("83 km selatan Kab. Sukabumi");
    expect(confirmed.event.tsunamiPotential).toBe(true);
    expect(confirmed.event.potentialText).toBe("Berpotensi tsunami, peringatan dini dari BMKG");
    expect(confirmed.event.feltText).toBe("IV Sukabumi");
    expect(confirmed.event.shakemapUrl).toBe("https://static.bmkg.go.id/tsunami.mmi.jpg");
    expect(confirmed.event.feeds).toEqual(["autogempa", "emsc"]);
    expect(confirmed.event.agencies).toEqual(["BMKG", "EMSC"]);
    expect(confirmed.event.sourceCount).toBe(2);
    expect(confirmed.payload).toMatchObject({
      type: "earthquake:updated",
      changedFields: ["feeds"],
    });
    expect(mock.feeds).toEqual([
      { earthquakeId: 1, feed: "autogempa" },
      { earthquakeId: 1, feed: "emsc" },
    ]);

    // Repeat poll of EMSC is completely silent/idempotent
    const repeat = await upsertEarthquake(mock.db, emscEvent, { now: NOW + 60_000 });
    expect(repeat.result).toBe("unchanged");
    expect(repeat.payload).toBeNull();
    expect(repeat.notify).toBe(false);
    expect(mock.logs).toHaveLength(2); // only initial new + first confirming feed update
  });

  it("does not merge cross-agency events whose magnitudes differ by more than 1.3", async () => {
    const mock = createMockStoreDb();
    await upsertEarthquake(
      mock.db,
      makeEvent({ eventKey: "5555555555555555", feed: "autogempa", source: "BMKG", magnitude: 6.2 }),
      { now: NOW },
    );
    const small = await upsertEarthquake(
      mock.db,
      makeEvent({ eventKey: "6666666666666666", feed: "emsc", source: "EMSC", magnitude: 4.0 }),
      { now: NOW + 5_000 },
    );
    expect(small.result).toBe("inserted");
    expect(mock.rows).toHaveLength(2);
  });
});

describe("createFeedPoller multi-source routing & EMSC WS handoff", () => {
  it("routes BMKG TEWS, InaTEWS, USGS, GFZ, and EMSC WS through fetchSourceFeed / ingestEvent and tracks lastEventCounts", async () => {
    const mock = createMockStoreDb();
    const published: EarthquakeStreamPayload[] = [];
    const notified: EarthquakeEvent[] = [];
    const seenUrls: string[] = [];

    let autogempaHits = 0;
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      seenUrls.push(url);
      if (url === "http://mock-bmkg.test/autogempa.json") {
        autogempaHits += 1;
        if (autogempaHits > 1) return new Response(null, { status: 304 });
        return new Response(
          JSON.stringify({
            Infogempa: {
              gempa: {
                Tanggal: "28 Okt 2026",
                Jam: "18:55:00 WIB",
                DateTime: "2026-10-28T11:55:00+00:00",
                Coordinates: "-7.22,107.62",
                Lintang: "7.22 LS",
                Bujur: "107.62 BT",
                Magnitude: "5.4",
                Kedalaman: "12 km",
                Wilayah: "25 km Tenggara Kab. Bandung",
                Potensi: "Tidak berpotensi tsunami",
              },
            },
          }),
          { status: 200, headers: { "content-type": "application/json", etag: '"bmkg-1"' } },
        );
      }
      if (url.includes("live30event.xml")) {
        return new Response(
          `<info><gempa><eventid>bmg2026abcd</eventid><waktu>2026/10/28  11:55:05.000</waktu><lintang>-7.24</lintang><bujur>107.60</bujur><dalam>14</dalam><mag>5.3</mag><area>Jawa Barat</area></gempa></info>`,
          { status: 200, headers: { "content-type": "application/xml" } },
        );
      }
      if (url.includes("earthquake.usgs.gov")) {
        return new Response(
          JSON.stringify({
            type: "FeatureCollection",
            features: [
              {
                id: "us7000test",
                type: "Feature",
                geometry: { type: "Point", coordinates: [107.65, -7.25, 18] },
                properties: {
                  time: Date.parse("2026-10-28T11:55:10.000Z"),
                  mag: 5.2,
                  magType: "mww",
                  place: "28 km SE of Bandung, Indonesia",
                  type: "earthquake",
                },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.includes("geofon.gfz.de")) {
        return new Response(
          [
            "#EventID|Time|Latitude|Longitude|Depth/km|Author|Catalog|Contributor|ContributorID|MagType|Magnitude|MagAuthor|EventLocationName",
            "gfz2026test|2026-10-28T11:55:12.00|-7.21|107.61|15.0|GFZ|GFZ|GFZ|gfz2026test|M|5.3|GFZ|Java, Indonesia",
          ].join("\n"),
          { status: 200, headers: { "content-type": "text/plain" } },
        );
      }
      return new Response(null, { status: 404 });
    };

    const poller = createFeedPoller({
      db: mock.db,
      logger: silentLogger,
      baseUrl: "http://mock-bmkg.test",
      fetchImpl,
      now: () => NOW,
      publish: async (payload) => void published.push(payload),
      notify: async (event) => void notified.push(event),
    });

    expect(await poller.poll("autogempa")).toEqual({ ok: true });
    expect(poller.lastEventCounts.autogempa).toBe(1);
    // 304 Not Modified preserves the last event count and returns exact { ok: true }
    expect(await poller.poll("autogempa")).toEqual({ ok: true });
    expect(poller.lastEventCounts.autogempa).toBe(1);

    // Confirming feeds from InaTEWS, USGS, GFZ, plus real-time EMSC WS push
    expect(await poller.poll("inatews")).toEqual({ ok: true });
    expect(await poller.poll("usgs")).toEqual({ ok: true });
    expect(await poller.poll("gfz")).toEqual({ ok: true });

    const wsFrame = JSON.stringify({
      action: "create",
      data: {
        id: "emsc_live_1",
        type: "Feature",
        geometry: { type: "Point", coordinates: [107.64, -7.23, -16] },
        properties: {
          unid: "emsc_live_1",
          time: "2026-10-28T11:55:15.0Z",
          lat: -7.23,
          lon: 107.64,
          depth: 16,
          mag: 5.1,
          flynn_region: "JAVA, INDONESIA",
        },
      },
    });
    const parsedWs = await handleEmscWsMessage(
      wsFrame,
      async (event) => {
        await poller.ingestEvent(event);
      },
      silentLogger,
    );
    expect(parsedWs?.source).toBe("EMSC");

    expect(seenUrls[0]).toBe("http://mock-bmkg.test/autogempa.json");
    expect(poller.lastEventCounts).toEqual({ autogempa: 1, inatews: 1, usgs: 1, gfz: 1 });
    // Still a single BMKG-authoritative row confirmed by all 5 agencies, notified only once!
    expect(mock.rows).toHaveLength(1);
    expect(mock.rows[0]?.source).toBe("BMKG");
    expect(mock.rows[0]?.magnitude).toBe(5.4);
    expect(notified).toHaveLength(1);
    expect(published.at(-1)?.event).toMatchObject({
      source: "BMKG",
      magnitude: 5.4,
      agencies: ["BMKG", "InaTEWS", "GFZ", "USGS", "EMSC"],
      sourceCount: 5,
    });
  });
});
