import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { classifyTsunamiPotential } from "@indoquake/bmkg";
import { diffByAuthority, diffSnapshots, isTsunamiAuthority, type EarthquakeSnapshot } from "../src/diff";

const base: EarthquakeSnapshot = {
  eventTimeUtc: "2026-09-16T01:11:31.000Z",
  magnitude: 4.8,
  depthKm: 31,
  latitude: -7.74,
  longitude: 106.55,
  regionName: "83 km selatan Kab. Sukabumi",
  potentialText: "Tidak berpotensi tsunami",
  feltText: null,
  shakemapUrl: null,
  tsunamiPotential: false,
};

describe("diffSnapshots", () => {
  it("returns no changes for identical snapshots", () => {
    const result = diffSnapshots(base, { ...base });
    expect(result.changes).toEqual([]);
    expect(result.updates).toEqual({});
  });

  it("ignores float4 round-trip noise", () => {
    const result = diffSnapshots(base, { ...base, magnitude: 4.800000190734863 });
    expect(result.changes).toEqual([]);
  });

  it("detects magnitude and depth revisions", () => {
    const result = diffSnapshots(base, {
      ...base,
      magnitude: 4.9,
      depthKm: 33,
    });
    expect(result.changes).toEqual([
      { field: "magnitude", oldValue: "4.8", newValue: "4.9" },
      { field: "depthKm", oldValue: "31", newValue: "33" },
    ]);
    expect(result.updates).toEqual({ magnitude: 4.9, depthKm: 33 });
  });

  it("keeps regionName sticky across feeds", () => {
    const result = diffSnapshots(base, {
      ...base,
      regionName: "Pusat gempa berada di laut 83 km selatan Sukabumi",
    });
    expect(result.changes).toEqual([]);
    expect(result.updates).toEqual({});
  });

  it("applies regionName when existing is empty", () => {
    const result = diffSnapshots(
      { ...base, regionName: "" },
      { ...base, regionName: "Sukabumi" },
    );
    expect(result.changes).toEqual([
      { field: "regionName", oldValue: "", newValue: "Sukabumi" },
    ]);
  });

  it("applies non-null feltText and ignores null overwrites", () => {
    const filled = diffSnapshots(base, { ...base, feltText: "III Sukabumi" });
    expect(filled.changes).toEqual([
      { field: "feltText", oldValue: null, newValue: "III Sukabumi" },
    ]);

    const cleared = diffSnapshots(
      { ...base, feltText: "III Sukabumi" },
      { ...base, feltText: null },
    );
    expect(cleared.changes).toEqual([]);
  });

  it("detects tsunamiPotential revisions but ignores null", () => {
    const raised = diffSnapshots(base, { ...base, tsunamiPotential: true });
    expect(raised.changes).toEqual([
      { field: "tsunamiPotential", oldValue: "false", newValue: "true" },
    ]);

    const unknown = diffSnapshots(base, { ...base, tsunamiPotential: null });
    expect(unknown.changes).toEqual([]);
  });

  it("keeps potentialText sticky once set", () => {
    const result = diffSnapshots(base, {
      ...base,
      potentialText: "Gempa ini dirasakan untuk diteruskan pada masyarakat",
    });
    expect(result.changes).toEqual([]);
  });
});

describe("diffSnapshots potentialText and the tsunami flag (A-05, D03)", () => {
  const NO = "Tidak berpotensi tsunami";
  const YES = "Berpotensi tsunami, peringatan dini dari BMKG";
  const FELT = "Gempa ini dirasakan untuk diteruskan pada masyarakat";

  it("replaces 'Tidak berpotensi tsunami' with 'Berpotensi tsunami' together with the flag", () => {
    const result = diffSnapshots(base, { ...base, potentialText: YES, tsunamiPotential: true });
    expect(result.updates).toEqual({ potentialText: YES, tsunamiPotential: true });
  });

  it("applies BMKG retracting true to false", () => {
    const raised = { ...base, potentialText: YES, tsunamiPotential: true };
    const result = diffSnapshots(raised, { ...base, potentialText: NO, tsunamiPotential: false });
    expect(result.updates).toEqual({ potentialText: NO, tsunamiPotential: false });
  });

  it("lets a classified text replace autogempa's felt notice", () => {
    const felt = { ...base, potentialText: FELT, tsunamiPotential: null };
    expect(diffSnapshots(felt, { ...base, potentialText: NO, tsunamiPotential: false }).updates).toEqual({
      potentialText: NO,
      tsunamiPotential: false,
    });
  });

  it("records a revised origin time", () => {
    const result = diffSnapshots(base, { ...base, eventTimeUtc: "2026-09-16T01:11:51.000Z" });
    expect(result.changes).toEqual([
      { field: "eventTimeUtc", oldValue: "2026-09-16T01:11:31.000Z", newValue: "2026-09-16T01:11:51.000Z" },
    ]);
  });

  const incoming = fc.constantFrom(NO, YES, FELT, null).map((potentialText) => ({
    potentialText,
    tsunamiPotential: classifyTsunamiPotential(potentialText),
  }));

  it("never stores a text that contradicts the stored flag, for any feed sequence (property)", () => {
    fc.assert(
      fc.property(fc.array(incoming, { minLength: 1, maxLength: 12 }), (sequence) => {
        const stored = sequence.reduce<EarthquakeSnapshot>(
          (current, next) => ({ ...current, ...diffSnapshots(current, { ...current, ...next }).updates }),
          { ...base, potentialText: null, tsunamiPotential: null },
        );
        const textSays = classifyTsunamiPotential(stored.potentialText);
        expect(textSays === null || textSays === stored.tsunamiPotential).toBe(true);
      }),
      { seed: 133, numRuns: 100 },
    );
  });

  it("is idempotent: applying the same record twice changes nothing the second time (property)", () => {
    fc.assert(
      fc.property(incoming, fc.double({ min: 1, max: 9, noNaN: true }), (next, magnitude) => {
        const record = { ...base, ...next, magnitude };
        const once = { ...base, ...diffSnapshots(base, record).updates };
        expect(diffSnapshots(once, record).changes).toEqual([]);
      }),
      { seed: 133, numRuns: 100 },
    );
  });
});

describe("diffByAuthority (multi-source authority ranking & tsunami safety)", () => {
  it("upgrades USGS preliminary event when official BMKG arrives", () => {
    const usgs: EarthquakeSnapshot = {
      ...base,
      magnitude: 5.0,
      depthKm: 35,
      regionName: "95 km S of Pelabuhanratu, Indonesia",
      potentialText: null,
      tsunamiPotential: null,
    };
    const bmkg: EarthquakeSnapshot = {
      ...base,
      magnitude: 5.2,
      depthKm: 28,
      regionName: "83 km selatan Kab. Sukabumi",
      potentialText: "Tidak berpotensi tsunami",
      tsunamiPotential: false,
    };
    const result = diffByAuthority(usgs, bmkg, {
      existingSource: "USGS",
      incomingSource: "BMKG",
      incomingFeed: "autogempa",
    });
    expect(result.confirmOnly).toBe(false);
    expect(result.sourceUpgrade).toBe("BMKG");
    expect(result.updates).toEqual({
      magnitude: 5.2,
      depthKm: 28,
      regionName: "83 km selatan Kab. Sukabumi",
      potentialText: "Tidak berpotensi tsunami",
      tsunamiPotential: false,
    });
    expect(result.changes.map((c) => c.field)).toContain("source");
    expect(result.changes.map((c) => c.field)).toContain("regionName");
  });

  it("treats EMSC or USGS arriving after BMKG as confirm-only and never overwrites BMKG or tsunami fields", () => {
    const bmkg: EarthquakeSnapshot = {
      ...base,
      magnitude: 6.2,
      depthKm: 15,
      potentialText: "Berpotensi tsunami, peringatan dini dari BMKG",
      tsunamiPotential: true,
      feltText: "IV-V Sukabumi",
      shakemapUrl: "https://static.bmkg.go.id/20260916.mmi.jpg",
    };
    const emsc: EarthquakeSnapshot = {
      ...base,
      magnitude: 5.8,
      depthKm: 24,
      latitude: -7.9,
      longitude: 106.7,
      regionName: "JAVA, INDONESIA",
      potentialText: "Tidak berpotensi tsunami",
      tsunamiPotential: false,
      feltText: "II Jakarta",
      shakemapUrl: null,
    };

    for (const [incomingSource, incomingFeed] of [
      ["EMSC", "emsc"],
      ["USGS", "usgs"],
      ["GFZ", "gfz"],
      ["InaTEWS", "inatews"],
    ] as const) {
      const result = diffByAuthority(bmkg, emsc, {
        existingSource: "BMKG",
        incomingSource,
        incomingFeed,
      });
      expect(result).toEqual({
        changes: [],
        updates: {},
        confirmOnly: true,
        sourceUpgrade: null,
      });
    }
  });

  it("enforces tsunami safety: GFZ upgrading USGS can update origin params but NEVER sets tsunami fields", () => {
    const usgs: EarthquakeSnapshot = {
      ...base,
      magnitude: 5.1,
      potentialText: null,
      tsunamiPotential: null,
    };
    const adversarialGfz: EarthquakeSnapshot = {
      ...base,
      magnitude: 5.3,
      potentialText: "Berpotensi tsunami",
      tsunamiPotential: true,
    };

    const result = diffByAuthority(usgs, adversarialGfz, {
      existingSource: "USGS",
      incomingSource: "GFZ",
      incomingFeed: "gfz",
    });
    expect(result.confirmOnly).toBe(false);
    expect(result.sourceUpgrade).toBe("GFZ");
    expect(result.updates.magnitude).toBe(5.3);
    expect(result.updates.tsunamiPotential).toBeUndefined();
    expect(result.updates.potentialText).toBeUndefined();
    expect(result.changes.some((c) => c.field === "tsunamiPotential" || c.field === "potentialText")).toBe(false);
  });

  it("identifies only BMKG TEWS and InaTEWS as tsunami authorities", () => {
    expect(isTsunamiAuthority("BMKG", "autogempa")).toBe(true);
    expect(isTsunamiAuthority("InaTEWS", "inatews")).toBe(true);
    expect(isTsunamiAuthority("USGS", "usgs")).toBe(false);
    expect(isTsunamiAuthority("EMSC", "emsc")).toBe(false);
    expect(isTsunamiAuthority("GFZ", "gfz")).toBe(false);
    expect(isTsunamiAuthority("UNKNOWN")).toBe(false);
  });
});
