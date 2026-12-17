import { describe, expect, it } from "vitest";
import { classifyDepthZone, estimateSeismicEnergy } from "../src";

describe("estimateSeismicEnergy", () => {
  it("matches Gutenberg-Richter reference magnitudes with Indonesian TNT labels", () => {
    const m3 = estimateSeismicEnergy(3.0);
    expect(m3.joules).toBeCloseTo(10 ** 9.3, -6);
    expect(m3.label).toBe("~477 kg TNT");

    const m4 = estimateSeismicEnergy(4.0);
    expect(m4.joules).toBeCloseTo(10 ** 10.8, -7);
    expect(m4.tntTons).toBeCloseTo(15.08, 1);
    expect(m4.label).toBe("~15 ton TNT");

    const m53 = estimateSeismicEnergy(5.3);
    expect(m53.label).toBe("~1,3 kiloton TNT");

    const m6 = estimateSeismicEnergy(6.0);
    expect(m6.label).toBe("~15 kiloton TNT");

    const m75 = estimateSeismicEnergy(7.5);
    expect(m75.label).toBe("~2,7 megaton TNT");

    const m93 = estimateSeismicEnergy(9.3);
    expect(m93.label).toBe("~1,3 gigaton TNT");
  });

  it("scales by ~31.62x per +1.0 magnitude step", () => {
    const e5 = estimateSeismicEnergy(5.0);
    const e6 = estimateSeismicEnergy(6.0);
    expect(e6.joules / e5.joules).toBeCloseTo(Math.sqrt(1000), 5);
    expect(e6.tntTons / e5.tntTons).toBeCloseTo(Math.sqrt(1000), 5);
  });

  it("handles non-finite and very small magnitudes cleanly", () => {
    expect(estimateSeismicEnergy(Number.NaN).joules).toBeGreaterThan(0);
    expect(estimateSeismicEnergy(0).label).toContain("TNT");
  });
});

describe("classifyDepthZone", () => {
  it("classifies shallow (< 60 km), intermediate (60-300 km), and deep (> 300 km)", () => {
    expect(classifyDepthZone(0)).toMatchObject({ zone: "dangkal", label: "Dangkal" });
    expect(classifyDepthZone(10)).toMatchObject({ zone: "dangkal", label: "Dangkal" });
    expect(classifyDepthZone(59.9)).toMatchObject({ zone: "dangkal", label: "Dangkal" });

    expect(classifyDepthZone(60)).toMatchObject({ zone: "menengah", label: "Menengah" });
    expect(classifyDepthZone(150)).toMatchObject({ zone: "menengah", label: "Menengah" });
    expect(classifyDepthZone(300)).toMatchObject({ zone: "menengah", label: "Menengah" });

    expect(classifyDepthZone(301)).toMatchObject({ zone: "dalam", label: "Dalam" });
    expect(classifyDepthZone(600)).toMatchObject({ zone: "dalam", label: "Dalam" });
  });

  it("clamps negative and non-finite depths safely", () => {
    expect(classifyDepthZone(-5).zone).toBe("dangkal");
    expect(classifyDepthZone(Number.NaN).zone).toBe("dangkal");
  });
});
