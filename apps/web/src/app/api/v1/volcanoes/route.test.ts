import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveVolcanoSnapshot } from "@/lib/live-aggregator";
import { GET } from "./route";

const SAMPLE_SNAPSHOT: LiveVolcanoSnapshot = {
  latencyMs: 120,
  lastOkAt: "2026-12-17T09:00:00.000Z",
  lastErrorAt: null,
  result: {
    live: true,
    updatedAt: "2026-12-17T09:00:00.000Z",
    source: "PVMBG / MAGMA Indonesia (Kementerian ESDM)",
    error: null,
    counts: { awas: 0, siaga: 2, waspada: 1, normal: 1 },
    volcanoes: [
      {
        slug: "merapi",
        name: "Merapi",
        province: "DI Yogyakarta & Jawa Tengah",
        latitude: -7.54,
        longitude: 110.44,
        elevationM: 2968,
        level: 3,
        status: "Siaga",
        region: "Jawa",
        updatedAt: "2026-12-17T09:00:00.000Z",
        reportUrl: "https://magma.esdm.go.id/v1/gunung-api/laporan",
      },
      {
        slug: "semeru",
        name: "Semeru",
        province: "Jawa Timur",
        latitude: -8.11,
        longitude: 112.92,
        elevationM: 3676,
        level: 3,
        status: "Siaga",
        region: "Jawa",
        updatedAt: "2026-12-17T09:00:00.000Z",
        reportUrl: null,
      },
      {
        slug: "anak-krakatau",
        name: "Anak Krakatau",
        province: "Lampung",
        latitude: -6.102,
        longitude: 105.423,
        elevationM: 157,
        level: 2,
        status: "Waspada",
        region: "Sumatera",
        updatedAt: "2026-12-17T09:00:00.000Z",
        reportUrl: null,
      },
      {
        slug: "guntur",
        name: "Guntur",
        province: "Jawa Barat",
        latitude: -7.143,
        longitude: 107.84,
        elevationM: 2249,
        level: 1,
        status: "Normal",
        region: "Jawa",
        updatedAt: "2026-12-17T09:00:00.000Z",
        reportUrl: null,
      },
    ],
  },
};

const getLiveVolcanoes = vi.hoisted(() => vi.fn(async () => SAMPLE_SNAPSHOT));

vi.mock("@/lib/live-aggregator", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/live-aggregator")>()),
  getLiveVolcanoes,
}));

async function call(query = "") {
  const response = await GET(new Request(`http://localhost/api/v1/volcanoes${query}`));
  return {
    status: response.status,
    cacheControl: response.headers.get("cache-control"),
    body: await response.json(),
  };
}

describe("GET /api/v1/volcanoes", () => {
  beforeEach(() => {
    getLiveVolcanoes.mockClear();
  });

  it("returns the full volcano list with cache-control and catalog counts", async () => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(res.cacheControl).toBe("public, max-age=60, stale-while-revalidate=240");
    expect(res.body.data).toHaveLength(4);
    expect(res.body.meta).toEqual({
      total: 4,
      live: true,
      updatedAt: "2026-12-17T09:00:00.000Z",
      counts: { awas: 0, siaga: 2, waspada: 1, normal: 1 },
      source: "PVMBG / MAGMA Indonesia (Kementerian ESDM)",
    });
  });

  it("filters by level, minLevel, and q", async () => {
    const siaga = await call("?level=3");
    expect(siaga.body.data.map((v: { slug: string }) => v.slug)).toEqual(["merapi", "semeru"]);
    expect(siaga.body.meta.total).toBe(2);
    expect(siaga.body.meta.counts.siaga).toBe(2);

    const elevated = await call("?minLevel=2");
    expect(elevated.body.data.map((v: { slug: string }) => v.slug)).toEqual(["merapi", "semeru", "anak-krakatau"]);

    const search = await call("?q=lampung");
    expect(search.body.data.map((v: { slug: string }) => v.slug)).toEqual(["anak-krakatau"]);
  });

  it.each([
    ["?level=0", "Parameter tidak valid: level"],
    ["?level=5", "Parameter tidak valid: level"],
    ["?level=siaga", "Parameter tidak valid: level"],
    ["?minLevel=1.5", "Parameter tidak valid: minLevel"],
    ["?minLevel=9", "Parameter tidak valid: minLevel"],
    [`?q=${"a".repeat(61)}`, "Parameter tidak valid: q"],
  ])("rejects invalid query %s with 400", async (query, error) => {
    const res = await call(query);
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error });
    expect(getLiveVolcanoes).not.toHaveBeenCalled();
  });
});
