import { describe, expect, it } from "vitest";
import { activeFeedsFor, loadConfig } from "../src/env";

const REQUIRED = { DATABASE_URL: "postgres://db", REDIS_URL: "redis://cache" };

describe("loadConfig", () => {
  it("defaults to per-feed intervals 10/20/30 s, multi-source intervals, keep-all retention and 72 h event log", () => {
    expect(loadConfig(REQUIRED)).toMatchObject({
      multiSourceEnabled: true,
      emscWsEnabled: true,
      pollIntervalsSeconds: {
        autogempa: 10,
        gempaterkini: 20,
        gempadirasakan: 30,
        inatews: 15,
        usgs: 45,
        emsc: 45,
        gfz: 60,
      },
      retentionDays: 0,
      eventLogRetentionHours: 72,
      bmkgBaseUrl: "https://data.bmkg.go.id/DataMKG/TEWS",
    });
  });

  it("lets the legacy BMKG_POLL_INTERVAL_SECONDS override all three BMKG TEWS feeds without altering others", () => {
    const config = loadConfig({ ...REQUIRED, BMKG_POLL_INTERVAL_SECONDS: "45", BMKG_POLL_AUTOGEMPA_SECONDS: "12" });
    expect(config.pollIntervalsSeconds).toEqual({
      autogempa: 45,
      gempaterkini: 45,
      gempadirasakan: 45,
      inatews: 15,
      usgs: 45,
      emsc: 45,
      gfz: 60,
    });
  });

  it("floors per-feed intervals at 5 s", () => {
    const config = loadConfig({
      ...REQUIRED,
      BMKG_POLL_AUTOGEMPA_SECONDS: "1",
      POLL_INATEWS_SECONDS: "2",
      POLL_USGS_SECONDS: "0",
      POLL_EMSC_SECONDS: "3",
      POLL_GFZ_SECONDS: "4",
    });
    expect(config.pollIntervalsSeconds).toMatchObject({
      autogempa: 5,
      inatews: 5,
      usgs: 5,
      emsc: 5,
      gfz: 5,
    });
  });

  it("supports MULTI_SOURCE_ENABLED, EMSC_WS_ENABLED, and per-source poll overrides", () => {
    const custom = loadConfig({
      ...REQUIRED,
      EMSC_WS_ENABLED: "false",
      POLL_INATEWS_SECONDS: "25",
      POLL_USGS_SECONDS: "90",
      POLL_EMSC_SECONDS: "75",
      POLL_GFZ_SECONDS: "120",
    });
    expect(custom.multiSourceEnabled).toBe(true);
    expect(custom.emscWsEnabled).toBe(false);
    expect(activeFeedsFor(custom)).toEqual([
      "autogempa",
      "gempaterkini",
      "gempadirasakan",
      "inatews",
      "usgs",
      "emsc",
      "gfz",
    ]);
    expect(custom.pollIntervalsSeconds).toMatchObject({
      inatews: 25,
      usgs: 90,
      emsc: 75,
      gfz: 120,
    });

    const bmkgOnly = loadConfig({ ...REQUIRED, MULTI_SOURCE_ENABLED: "false" });
    expect(bmkgOnly.multiSourceEnabled).toBe(false);
    expect(bmkgOnly.emscWsEnabled).toBe(false);
    expect(activeFeedsFor(bmkgOnly)).toEqual(["autogempa", "gempaterkini", "gempadirasakan"]);
  });

  it.each([
    [undefined, true],
    ["on", true],
    ["off", false],
    [" OFF ", false],
  ])("REGION_BACKFILL=%s runs the region backfill: %s", (value, expected) => {
    expect(loadConfig({ ...REQUIRED, REGION_BACKFILL: value }).regionBackfill).toBe(expected);
  });

  it("keeps RETENTION_DAYS when it is positive", () => {
    expect(loadConfig({ ...REQUIRED, RETENTION_DAYS: "30" }).retentionDays).toBe(30);
  });
});
