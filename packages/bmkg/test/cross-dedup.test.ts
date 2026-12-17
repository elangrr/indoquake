import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  CROSS_SOURCE_MAX_DISTANCE_KM,
  CROSS_SOURCE_MAX_MAG_DELTA,
  CROSS_SOURCE_MAX_TIME_DELTA_MS,
  agencyOfFeed,
  agencyPriority,
  findCrossSourceDuplicate,
} from "../src";

describe("agencyOfFeed & agencyPriority", () => {
  it("maps feeds and agency names to canonical AgencyId", () => {
    expect(agencyOfFeed("autogempa")).toBe("BMKG");
    expect(agencyOfFeed("gempaterkini")).toBe("BMKG");
    expect(agencyOfFeed("gempadirasakan")).toBe("BMKG");
    expect(agencyOfFeed("BMKG")).toBe("BMKG");
    expect(agencyOfFeed("inatews")).toBe("InaTEWS");
    expect(agencyOfFeed("InaTEWS")).toBe("InaTEWS");
    expect(agencyOfFeed("usgs")).toBe("USGS");
    expect(agencyOfFeed("emsc")).toBe("EMSC");
    expect(agencyOfFeed("gfz")).toBe("GFZ");
  });

  it("ranks authority strictly: BMKG > InaTEWS > GFZ > USGS > EMSC", () => {
    expect(agencyPriority("autogempa")).toBe(40);
    expect(agencyPriority("BMKG")).toBe(40);
    expect(agencyPriority("inatews")).toBe(30);
    expect(agencyPriority("InaTEWS")).toBe(30);
    expect(agencyPriority("gfz")).toBe(22);
    expect(agencyPriority("usgs")).toBe(20);
    expect(agencyPriority("emsc")).toBe(15);
    expect(agencyPriority("BMKG")).toBeGreaterThan(agencyPriority("InaTEWS"));
    expect(agencyPriority("InaTEWS")).toBeGreaterThan(agencyPriority("GFZ"));
    expect(agencyPriority("GFZ")).toBeGreaterThan(agencyPriority("USGS"));
    expect(agencyPriority("USGS")).toBeGreaterThan(agencyPriority("EMSC"));
  });
});

describe("findCrossSourceDuplicate", () => {
  const BMKG_ROW = {
    id: 1,
    eventTimeUtc: "2026-12-16T02:36:44.000Z",
    latitude: -7.71,
    longitude: 128.99,
    magnitude: 4.5,
    source: "BMKG",
  };

  it("matches real Banda Sea event across USGS, GFZ, and BMKG", () => {
    const gfz = {
      eventTimeUtc: "2026-12-16T02:36:46.390Z",
      latitude: -7.728,
      longitude: 128.972,
      magnitude: 4.67,
      source: "GFZ",
    };
    const match = findCrossSourceDuplicate(gfz, [BMKG_ROW]);
    expect(match).not.toBeNull();
    expect(match?.row.id).toBe(1);
    expect(match?.sameAgency).toBe(false);
    expect(match?.distanceKm).toBeLessThan(5);
    expect(match?.magnitudeDelta).toBeCloseTo(0.17, 2);
  });

  it("uses tighter 60s/50km window for same-agency events", () => {
    const sameAgency70s = {
      eventTimeUtc: "2026-12-16T02:37:54.000Z",
      latitude: -7.71,
      longitude: 128.99,
      magnitude: 4.5,
      source: "BMKG",
    };
    expect(findCrossSourceDuplicate(sameAgency70s, [BMKG_ROW])).toBeNull();

    const crossAgency70s = { ...sameAgency70s, source: "USGS" };
    expect(findCrossSourceDuplicate(crossAgency70s, [BMKG_ROW])?.row.id).toBe(1);

    const sameAgency60km = {
      eventTimeUtc: BMKG_ROW.eventTimeUtc,
      latitude: BMKG_ROW.latitude - 60 / 111.195,
      longitude: BMKG_ROW.longitude,
      magnitude: 4.5,
      source: "BMKG",
    };
    expect(findCrossSourceDuplicate(sameAgency60km, [BMKG_ROW])).toBeNull();

    const crossAgency60km = { ...sameAgency60km, source: "EMSC" };
    expect(findCrossSourceDuplicate(crossAgency60km, [BMKG_ROW])?.row.id).toBe(1);
  });

  it("rejects cross-agency pairs beyond 90s, 85km, or 1.3 magnitude delta", () => {
    expect(CROSS_SOURCE_MAX_TIME_DELTA_MS).toBe(90_000);
    expect(CROSS_SOURCE_MAX_DISTANCE_KM).toBe(85);
    expect(CROSS_SOURCE_MAX_MAG_DELTA).toBe(1.3);

    expect(
      findCrossSourceDuplicate(
        {
          eventTimeUtc: "2026-12-16T02:38:15.000Z", // 91 s
          latitude: -7.71,
          longitude: 128.99,
          magnitude: 4.5,
          source: "USGS",
        },
        [BMKG_ROW],
      ),
    ).toBeNull();

    expect(
      findCrossSourceDuplicate(
        {
          eventTimeUtc: BMKG_ROW.eventTimeUtc,
          latitude: BMKG_ROW.latitude - 86 / 111.195,
          longitude: BMKG_ROW.longitude,
          magnitude: 4.5,
          source: "USGS",
        },
        [BMKG_ROW],
      ),
    ).toBeNull();

    expect(
      findCrossSourceDuplicate(
        {
          eventTimeUtc: BMKG_ROW.eventTimeUtc,
          latitude: BMKG_ROW.latitude,
          longitude: BMKG_ROW.longitude,
          magnitude: 6.0, // delta 1.5 > 1.3
          source: "USGS",
        },
        [BMKG_ROW],
      ),
    ).toBeNull();
  });

  it("is symmetric across arbitrary cross-agency pairs (property)", () => {
    const point = fc.record({
      eventTimeUtc: fc
        .integer({ min: 0, max: 200 })
        .map((s) => new Date(Date.UTC(2026, 11, 16) + s * 1000).toISOString()),
      latitude: fc.double({ min: -9, max: -6, noNaN: true }),
      longitude: fc.double({ min: 105, max: 112, noNaN: true }),
      magnitude: fc.double({ min: 2, max: 7, noNaN: true }),
    });
    fc.assert(
      fc.property(point, point, (a, b) => {
        const qa = { ...a, source: "BMKG" };
        const qb = { ...b, source: "USGS" };
        expect(findCrossSourceDuplicate(qa, [qb]) !== null).toBe(
          findCrossSourceDuplicate(qb, [qa]) !== null,
        );
      }),
      { seed: 42, numRuns: 100 },
    );
  });
});
