import { describe, expect, it } from "vitest";
import type { EarthquakeEvent } from "@indoquake/shared";
import { applyFeedFilter, FEED_FILTERS } from "./feed-panel";

function makeEvent(overrides: Partial<EarthquakeEvent>): EarthquakeEvent {
  return {
    eventKey: "aaaaaaaaaaaaaaaa",
    eventTimeUtc: "2026-12-17T02:00:00.000Z",
    eventTimeWib: "17 Des 2026 09:00:00 WIB",
    latitude: -7.5,
    longitude: 110.4,
    depthKm: 15,
    magnitude: 4.5,
    regionName: "Pusat gempa di darat",
    potentialText: "Tidak berpotensi tsunami",
    tsunamiPotential: false,
    feltText: null,
    shakemapUrl: null,
    source: "BMKG",
    ...overrides,
  };
}

describe("FeedPanel filters", () => {
  it("exposes the Multi-sumber filter alongside existing filters", () => {
    expect(FEED_FILTERS.map((f) => f.id)).toEqual(["all", "m5", "felt", "tsunami", "multi", "near"]);
  });

  it("filters multi-source confirmed earthquakes cleanly", () => {
    const single = makeEvent({ eventKey: "1111111111111111", source: "BMKG" });
    const multiByAgencies = makeEvent({
      eventKey: "2222222222222222",
      source: "BMKG",
      agencies: ["BMKG", "USGS", "EMSC"],
      sourceCount: 3,
    });
    const multiByFeeds = makeEvent({
      eventKey: "3333333333333333",
      source: "BMKG",
      feeds: ["autogempa", "gfz"],
    });

    const result = applyFeedFilter([single, multiByAgencies, multiByFeeds], "multi");
    expect(result.map((e) => e.eventKey)).toEqual(["2222222222222222", "3333333333333333"]);
  });
});
