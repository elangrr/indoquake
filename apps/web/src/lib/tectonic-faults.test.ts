import { describe, expect, it } from "vitest";
import { TECTONIC_FAULTS } from "./tectonic-faults";

describe("TECTONIC_FAULTS", () => {
  it("contains the 7 major Indonesian Ring of Fire trenches and active faults", () => {
    expect(TECTONIC_FAULTS.length).toBe(7);
    const ids = TECTONIC_FAULTS.map((item) => item.id);
    expect(ids).toContain("sunda-megathrust");
    expect(ids).toContain("banda-arc");
    expect(ids).toContain("sumatran-fault");
    expect(ids).toContain("palu-koro-fault");
    expect(ids).toContain("north-sulawesi-trench");
    expect(ids).toContain("molucca-collision");
    expect(ids).toContain("new-guinea-trench");
  });

  it("keeps every vertex within valid Indonesian geographic bounds", () => {
    for (const fault of TECTONIC_FAULTS) {
      expect(fault.coordinates.length).toBeGreaterThanOrEqual(4);
      for (const [lat, lon] of fault.coordinates) {
        expect(lat).toBeGreaterThanOrEqual(-12);
        expect(lat).toBeLessThanOrEqual(7.5);
        expect(lon).toBeGreaterThanOrEqual(92);
        expect(lon).toBeLessThanOrEqual(142);
      }
    }
  });
});
