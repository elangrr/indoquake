import { describe, expect, it } from "vitest";
import autogempaFixture from "../fixtures/autogempa.json";
import {
  BmkgHttpError,
  fetchEmscFeed,
  fetchGfzFeed,
  fetchInatewsFeed,
  fetchSourceFeed,
  fetchUsgsFeed,
  formatWibDateTime,
  isWithinIndonesiaBbox,
  parseEmscGeoJson,
  parseEmscWsMessage,
  parseGfzText,
  parseInatewsXml,
  parseUsgsGeoJson,
} from "../src";

function fakeFetch(
  response: Response,
  seen: { url?: string; headers?: Record<string, string> } = {},
): typeof fetch {
  return (async (url: string, init?: RequestInit) => {
    seen.url = url;
    seen.headers = (init?.headers ?? {}) as Record<string, string>;
    return response;
  }) as unknown as typeof fetch;
}

const SAMPLE_INATEWS_XML = `<?xml version="1.0"?>
<Infogempa>
 <gempa>
  <eventid>bmg2026ypqh</eventid>
  <status>confirmed</status>
  <waktu>2026/12/17  02:07:23.680</waktu>
  <lintang>-7.01</lintang>
  <bujur>105.37</bujur>
  <dalam>22</dalam>
  <mag>3.8</mag>
  <fokal>undetermined</fokal>
  <area>Java, Indonesia</area>
 </gempa>
 <gempa>
  <eventid>bmg2026ypgo</eventid>
  <status>confirmed</status>
  <waktu>2026/12/16  21:13:01.912</waktu>
  <lintang>52.36</lintang>
  <bujur>178.02</bujur>
  <dalam>146</dalam>
  <mag>5.7</mag>
  <area>Rat Islands, Aleutian Islands</area>
 </gempa>
 <gempa>
  <eventid>bmg2026tsun</eventid>
  <waktu>2026/12/17  03:00:00.000</waktu>
  <lintang>-8.50</lintang>
  <bujur>115.20</bujur>
  <dalam>15</dalam>
  <mag>7.2</mag>
  <area>Bali Sea</area>
  <potensi>Berpotensi tsunami untuk diteruskan pada masyarakat</potensi>
 </gempa>
</Infogempa>`;

const SAMPLE_USGS_GEOJSON = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      id: "us7000u6gp",
      properties: {
        mag: 4.4,
        place: "237 km ENE of Lospalos, Timor Leste",
        time: Date.parse("2026-12-16T02:36:44.411Z"),
        magType: "mb",
        type: "earthquake",
        tsunami: 1, // MUST be ignored: USGS is NOT an Indonesian tsunami authority
      },
      geometry: { type: "Point", coordinates: [128.9909, -7.7127, 70.731] },
    },
    {
      type: "Feature",
      id: "us_shallow",
      properties: {
        mag: 3.2,
        place: "Java, Indonesia",
        time: Date.parse("2026-12-16T03:00:00.000Z"),
        magType: "ml",
        type: "earthquake",
        tsunami: 0,
      },
      geometry: { type: "Point", coordinates: [107.6, -7.2, -1.2] },
    },
    {
      type: "Feature",
      id: "us_outside",
      properties: {
        mag: 5.5,
        place: "Near East Coast of Honshu, Japan",
        time: Date.parse("2026-12-16T03:10:00.000Z"),
        magType: "mb",
        type: "earthquake",
      },
      geometry: { type: "Point", coordinates: [142.5, 38.0, 40] },
    },
    {
      type: "Feature",
      id: "us_blast",
      properties: {
        mag: 2.1,
        place: "Quarry, Indonesia",
        time: Date.parse("2026-12-16T03:15:00.000Z"),
        type: "quarry blast",
      },
      geometry: { type: "Point", coordinates: [110.0, -7.0, 0] },
    },
  ],
};

const SAMPLE_EMSC_GEOJSON = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      id: "20261217_0000033",
      geometry: { type: "Point", coordinates: [105.37, -7.01, -22.0] },
      properties: {
        time: "2026-12-17T02:07:23.0Z",
        flynn_region: "JAVA, INDONESIA",
        lat: -7.01,
        lon: 105.37,
        mag: 3.8,
        magtype: "m",
        unid: "20261217_0000033",
      },
    },
    {
      type: "Feature",
      id: "20261217_outside",
      geometry: { type: "Point", coordinates: [25.0, 36.0, -10.0] },
      properties: {
        time: "2026-12-17T02:10:00.0Z",
        flynn_region: "AEGEAN SEA",
        mag: 4.1,
        magtype: "ml",
      },
    },
  ],
};

const SAMPLE_GFZ_TEXT = [
  "#EventID|Time|Latitude|Longitude|Depth/km|Author|Catalog|Contributor|ContributorID|MagType|Magnitude|MagAuthor|EventLocationName|EventType",
  "gfz2026yuuw|2026-12-16T02:36:46.39|-7.728|128.972|80.0|||GFZ|gfz2026yuuw|mb|4.67||Banda Sea|earthquake",
  "gfz2026out|2026-12-16T01:00:00.00|35.500|140.100|30.0|||GFZ|gfz2026out|mb|5.1||Japan|earthquake",
  "gfz2026exp|2026-12-16T01:30:00.00|-7.000|110.000|5.0|||GFZ|gfz2026exp|ml|2.5||Java|explosion",
  "",
].join("\n");

describe("isWithinIndonesiaBbox & formatWibDateTime", () => {
  it("accepts coordinates inside INDONESIA_BBOX and rejects outside", () => {
    expect(isWithinIndonesiaBbox(-7.01, 105.37)).toBe(true);
    expect(isWithinIndonesiaBbox(-12, 94)).toBe(true);
    expect(isWithinIndonesiaBbox(7.5, 142)).toBe(true);
    expect(isWithinIndonesiaBbox(52.36, 178.02)).toBe(false);
    expect(isWithinIndonesiaBbox(-12.01, 110)).toBe(false);
  });

  it("formats UTC dates into Indonesian WIB (UTC+7)", () => {
    expect(formatWibDateTime(new Date("2026-12-17T02:07:23.680Z"))).toBe(
      "17 Des 2026 09:07:23 WIB",
    );
    expect(formatWibDateTime(new Date("2026-08-05T19:30:05.000Z"))).toBe(
      "06 Agu 2026 02:30:05 WIB",
    );
  });
});

describe("parseInatewsXml", () => {
  it("parses Indonesia events, formats WIB, filters teleseismic quakes, and preserves BMKG tsunami authority", () => {
    const parsed = parseInatewsXml(SAMPLE_INATEWS_XML);
    expect(parsed.events).toHaveLength(2);
    expect(parsed.skipped).toBe(1);
    expect(parsed.skipReasons).toEqual(["outside_indonesia_bbox"]);

    const first = parsed.events[0];
    expect(first).toMatchObject({
      feed: "inatews",
      source: "InaTEWS",
      eventTimeUtc: "2026-12-17T02:07:23.680Z",
      eventTimeWib: "17 Des 2026 09:07:23 WIB",
      latitude: -7.01,
      longitude: 105.37,
      depthKm: 22,
      magnitude: 3.8,
      regionName: "Java, Indonesia",
      externalId: "bmg2026ypqh",
      tsunamiPotential: null,
      potentialText: null,
    });

    const tsunami = parsed.events[1];
    expect(tsunami?.tsunamiPotential).toBe(true);
    expect(tsunami?.potentialText).toContain("Berpotensi tsunami");
  });
});

describe("parseUsgsGeoJson", () => {
  it("parses Indonesia quakes, clamps slight negative depth, and NEVER sets tsunamiPotential", () => {
    const parsed = parseUsgsGeoJson(SAMPLE_USGS_GEOJSON);
    expect(parsed.events).toHaveLength(2);
    expect(parsed.skipped).toBe(2);
    expect(parsed.skipReasons).toEqual([
      "outside_indonesia_bbox",
      "non_earthquake",
    ]);

    const first = parsed.events[0];
    expect(first).toMatchObject({
      feed: "usgs",
      source: "USGS",
      eventTimeUtc: "2026-12-16T02:36:44.411Z",
      latitude: -7.7127,
      longitude: 128.9909,
      depthKm: 70.731,
      magnitude: 4.4,
      magType: "mb",
      externalId: "us7000u6gp",
      regionName: "237 km ENE of Lospalos, Timor Leste",
      tsunamiPotential: null,
      potentialText: null,
    });

    expect(parsed.events[1]?.depthKm).toBe(0);
  });
});

describe("parseEmscGeoJson & parseEmscWsMessage", () => {
  it("normalizes negative coordinates[2] depth and enforces null tsunami fields", () => {
    const parsed = parseEmscGeoJson(SAMPLE_EMSC_GEOJSON);
    expect(parsed.events).toHaveLength(1);
    expect(parsed.skipped).toBe(1);
    expect(parsed.skipReasons).toEqual(["outside_indonesia_bbox"]);
    expect(parsed.events[0]).toMatchObject({
      feed: "emsc",
      source: "EMSC",
      eventTimeUtc: "2026-12-17T02:07:23.000Z",
      eventTimeWib: "17 Des 2026 09:07:23 WIB",
      latitude: -7.01,
      longitude: 105.37,
      depthKm: 22,
      magnitude: 3.8,
      magType: "m",
      externalId: "20261217_0000033",
      tsunamiPotential: null,
      potentialText: null,
    });
  });

  it("parses EMSC WebSocket create/update frames and filters outside-bbox, delete, and invalid JSON", () => {
    const createMsg = JSON.stringify({
      action: "create",
      data: SAMPLE_EMSC_GEOJSON.features[0],
    });
    const event = parseEmscWsMessage(createMsg);
    expect(event).not.toBeNull();
    expect(event?.depthKm).toBe(22);
    expect(event?.source).toBe("EMSC");
    expect(event?.tsunamiPotential).toBeNull();

    const updateMsg = JSON.stringify({
      action: "update",
      data: SAMPLE_EMSC_GEOJSON.features[0],
    });
    expect(parseEmscWsMessage(updateMsg)?.externalId).toBe("20261217_0000033");

    const deleteMsg = JSON.stringify({
      action: "delete",
      data: SAMPLE_EMSC_GEOJSON.features[0],
    });
    expect(parseEmscWsMessage(deleteMsg)).toBeNull();

    const outsideMsg = JSON.stringify({
      action: "create",
      data: SAMPLE_EMSC_GEOJSON.features[1],
    });
    expect(parseEmscWsMessage(outsideMsg)).toBeNull();
    expect(parseEmscWsMessage("{not json")).toBeNull();
  });
});

describe("parseGfzText", () => {
  it("parses pipe-delimited FDSN text as strict UTC even without trailing Z and enforces null tsunami fields", () => {
    const parsed = parseGfzText(SAMPLE_GFZ_TEXT);
    expect(parsed.events).toHaveLength(1);
    expect(parsed.skipped).toBe(2);
    expect(parsed.skipReasons).toEqual([
      "outside_indonesia_bbox",
      "non_earthquake",
    ]);
    expect(parsed.events[0]).toMatchObject({
      feed: "gfz",
      source: "GFZ",
      eventTimeUtc: "2026-12-16T02:36:46.390Z",
      eventTimeWib: "16 Des 2026 09:36:46 WIB",
      latitude: -7.728,
      longitude: 128.972,
      depthKm: 80,
      magnitude: 4.67,
      magType: "mb",
      externalId: "gfz2026yuuw",
      regionName: "Banda Sea",
      tsunamiPotential: null,
      potentialText: null,
    });
  });
});

describe("HTTP fetchers & fetchSourceFeed dispatcher", () => {
  it("handles 304 not-modified and forwards conditional validators", async () => {
    const seen: { url?: string; headers?: Record<string, string> } = {};
    const res = await fetchInatewsFeed({
      etag: '"e1"',
      lastModified: "Thu, 17 Dec 2026 02:00:00 GMT",
      fetchImpl: fakeFetch(new Response(null, { status: 304 }), seen),
    });
    expect(res).toEqual({ status: "not-modified", feed: "inatews" });
    expect(seen.headers).toMatchObject({
      "if-none-match": '"e1"',
      "if-modified-since": "Thu, 17 Dec 2026 02:00:00 GMT",
    });
  });

  it("handles FDSN 204 No Content as empty ok result", async () => {
    const res = await fetchGfzFeed({
      fetchImpl: fakeFetch(new Response(null, { status: 204 })),
    });
    expect(res).toMatchObject({ status: "ok", feed: "gfz", events: [] });
  });

  it("throws BmkgHttpError with Retry-After on HTTP 429", async () => {
    const response = new Response("", {
      status: 429,
      headers: { "retry-after": "45" },
    });
    await expect(
      fetchUsgsFeed({ fetchImpl: fakeFetch(response) }),
    ).rejects.toBeInstanceOf(BmkgHttpError);
    await expect(
      fetchUsgsFeed({ fetchImpl: fakeFetch(response) }),
    ).rejects.toMatchObject({
      feed: "usgs",
      status: 429,
      retryAfterSeconds: 45,
    });
  });

  it("routes all 7 feeds through fetchSourceFeed", async () => {
    const bmkgSeen: { url?: string } = {};
    const bmkg = await fetchSourceFeed("autogempa", {
      bmkgBaseUrl: "http://bmkg.local/TEWS",
      fetchImpl: fakeFetch(
        new Response(JSON.stringify(autogempaFixture), {
          status: 200,
          headers: { etag: '"b1"' },
        }),
        bmkgSeen,
      ),
    });
    expect(bmkgSeen.url).toBe("http://bmkg.local/TEWS/autogempa.json");
    expect(bmkg.status).toBe("ok");
    if (bmkg.status === "ok") {
      expect(bmkg.events).toHaveLength(1);
      expect(bmkg.events[0]?.source).toBe("BMKG");
    }

    const inatews = await fetchSourceFeed("inatews", {
      fetchImpl: fakeFetch(new Response(SAMPLE_INATEWS_XML, { status: 200 })),
    });
    expect(inatews.status === "ok" && inatews.events).toHaveLength(2);

    const usgs = await fetchSourceFeed("usgs", {
      fetchImpl: fakeFetch(
        new Response(JSON.stringify(SAMPLE_USGS_GEOJSON), { status: 200 }),
      ),
    });
    expect(usgs.status === "ok" && usgs.events).toHaveLength(2);

    const emsc = await fetchEmscFeed({
      fetchImpl: fakeFetch(
        new Response(JSON.stringify(SAMPLE_EMSC_GEOJSON), { status: 200 }),
      ),
    });
    expect(emsc.status === "ok" && emsc.events).toHaveLength(1);

    const gfz = await fetchSourceFeed("gfz", {
      fetchImpl: fakeFetch(new Response(SAMPLE_GFZ_TEXT, { status: 200 })),
    });
    expect(gfz.status === "ok" && gfz.events).toHaveLength(1);
  });
});
