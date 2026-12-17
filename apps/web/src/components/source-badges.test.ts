import { describe, expect, it } from "vitest";
import { formatAgencyList, resolveEventAgencies, resolveSourceCount } from "./source-badges";

describe("source-badges helpers", () => {
  it("falls back cleanly to BMKG for legacy single-source rows", () => {
    const legacy = { source: "BMKG" };
    expect(resolveEventAgencies(legacy)).toEqual(["BMKG"]);
    expect(resolveSourceCount(legacy)).toBe(1);
    expect(formatAgencyList(legacy)).toBe("BMKG");
  });

  it("orders multi-agency confirmation in canonical authority order", () => {
    const event = {
      source: "BMKG",
      agencies: ["EMSC", "USGS", "BMKG", "InaTEWS", "GFZ"] as const,
      sourceCount: 5,
    };
    expect(resolveEventAgencies({ ...event, agencies: [...event.agencies] })).toEqual([
      "BMKG",
      "InaTEWS",
      "GFZ",
      "USGS",
      "EMSC",
    ]);
    expect(resolveSourceCount({ ...event, agencies: [...event.agencies] })).toBe(5);
    expect(formatAgencyList({ ...event, agencies: [...event.agencies] })).toBe(
      "BMKG · InaTEWS · GFZ · USGS · EMSC",
    );
  });

  it("derives deduplicated agencies from feeds when agencies array is absent", () => {
    const event = {
      source: "BMKG",
      feeds: ["autogempa", "gempaterkini", "usgs", "emsc"],
    };
    expect(resolveEventAgencies(event)).toEqual(["BMKG", "USGS", "EMSC"]);
    expect(resolveSourceCount(event)).toBe(3);
  });

  it("respects higher explicit sourceCount when provided", () => {
    const event = {
      source: "InaTEWS",
      agencies: ["InaTEWS", "USGS"] as ("InaTEWS" | "USGS")[],
      sourceCount: 3,
    };
    expect(resolveSourceCount(event)).toBe(3);
  });
});
