import { describe, expect, it } from "vitest";
import {
  VOLCANO_CATALOG,
  countVolcanoLevels,
  fetchMagmaVolcanoes,
  isWithinIndonesiaBbox,
  mergeVolcanoCatalog,
  parseMagmaAlertHtml,
  volcanoStatusLabel,
} from "../src";

const SAMPLE_MAGMA_HTML = `
<table>
  <tbody>
    <tr>
      <td rowspan="2"><a href="">Level IV (Awas)</a><span>Erupsi</span></td>
      <td rowspan="2">1</td>
    </tr>
    <tr>
      <td>Lewotobi Laki-laki - Nusa Tenggara Timur <a href="https://magma.esdm.go.id/v1/gunung-api/laporan/999">Lihat laporan</a></td>
    </tr>
    <tr>
      <td rowspan="3"><a href="">Level III (Siaga)</a></td>
      <td rowspan="3">2</td>
    </tr>
    <tr>
      <td>Merapi - Daerah Istimewa Yogyakarta dan Jawa Tengah <a href="https://magma.esdm.go.id/v1/gunung-api/laporan/101">Lihat laporan</a></td>
    </tr>
    <tr>
      <td>Semeru - Jawa Timur <a href="https://magma.esdm.go.id/v1/gunung-api/laporan/102">Lihat laporan</a></td>
    </tr>
    <tr>
      <td rowspan="2"><a href="">Level II (Waspada)</a></td>
      <td rowspan="2">1</td>
    </tr>
    <tr>
      <td>Ile Lewotolok - Nusa Tenggara Timur <a href="https://magma.esdm.go.id/v1/gunung-api/laporan/201">Lihat laporan</a></td>
    </tr>
    <tr>
      <td rowspan="2"><a href="">Level I (Normal)</a></td>
      <td rowspan="2">1</td>
    </tr>
    <tr>
      <td>Tangkuban Perahu - Jawa Barat <a href="https://magma.esdm.go.id/v1/gunung-api/laporan/301">Lihat laporan</a></td>
    </tr>
  </tbody>
</table>`;

const EMPTY_LEVEL_IV_HTML = `
<table><tbody>
  <tr>
    <td rowspan="1"><a href="">Level IV (Awas)</a></td>
    <td rowspan="1">0</td>
    <td>Tidak ada gunung api Level IV (Awas)</td>
  </tr>
  <tr>
    <td rowspan="2"><a href="">Level III (Siaga)</a></td>
    <td rowspan="2">1</td>
  </tr>
  <tr>
    <td>Awu - Sulawesi Utara <a href="https://magma.esdm.go.id/v1/gunung-api/laporan/333">Lihat laporan</a></td>
  </tr>
</tbody></table>`;

describe("VOLCANO_CATALOG", () => {
  it("contains all 69 verified PVMBG volcanoes with unique slugs and valid Indonesian coordinates", () => {
    expect(VOLCANO_CATALOG).toHaveLength(69);
    const slugs = new Set<string>();
    for (const v of VOLCANO_CATALOG) {
      expect(slugs.has(v.slug)).toBe(false);
      slugs.add(v.slug);
      expect(isWithinIndonesiaBbox(v.latitude, v.longitude)).toBe(true);
      expect(v.elevationM).toBeGreaterThanOrEqual(0);
      expect(v.name.trim().length).toBeGreaterThan(0);
      expect(v.province.trim().length).toBeGreaterThan(0);
      expect(v.region.trim().length).toBeGreaterThan(0);
    }
  });

  it("maps alert levels 1..4 to Indonesian labels", () => {
    expect(volcanoStatusLabel(1)).toBe("Normal");
    expect(volcanoStatusLabel(2)).toBe("Waspada");
    expect(volcanoStatusLabel(3)).toBe("Siaga");
    expect(volcanoStatusLabel(4)).toBe("Awas");
  });
});

describe("parseMagmaAlertHtml & mergeVolcanoCatalog", () => {
  it("parses all 4 alert levels and ignores empty Level IV placeholders", () => {
    const entries = parseMagmaAlertHtml(SAMPLE_MAGMA_HTML);
    expect(entries).toHaveLength(5);
    expect(entries[0]).toMatchObject({
      name: "Lewotobi Laki-laki",
      province: "Nusa Tenggara Timur",
      level: 4,
      status: "Awas",
      reportUrl: "https://magma.esdm.go.id/v1/gunung-api/laporan/999",
    });

    const emptyL4 = parseMagmaAlertHtml(EMPTY_LEVEL_IV_HTML);
    expect(emptyL4).toHaveLength(1);
    expect(emptyL4[0]?.name).toBe("Awu");
    expect(emptyL4[0]?.level).toBe(3);
  });

  it("overlays live levels (including spelling aliases) onto all 69 volcanoes and sorts highest level first", () => {
    const live = parseMagmaAlertHtml(SAMPLE_MAGMA_HTML);
    const merged = mergeVolcanoCatalog(live, "2026-12-17T02:00:00.000Z");
    expect(merged).toHaveLength(69);
    expect(merged[0]?.slug).toBe("lewotobi-laki-laki");
    expect(merged[0]?.level).toBe(4);
    expect(merged[0]?.status).toBe("Awas");

    const lewotolok = merged.find((v) => v.slug === "ili-lewotolok");
    expect(lewotolok?.reportUrl).toBe(
      "https://magma.esdm.go.id/v1/gunung-api/laporan/201",
    );
    const tangkuban = merged.find((v) => v.slug === "tangkuban-parahu");
    expect(tangkuban?.reportUrl).toBe(
      "https://magma.esdm.go.id/v1/gunung-api/laporan/301",
    );

    const counts = countVolcanoLevels(merged);
    expect(counts.awas + counts.siaga + counts.waspada + counts.normal).toBe(69);
    expect(counts.awas).toBe(1);
  });
});

describe("fetchMagmaVolcanoes", () => {
  it("returns live: true when MAGMA returns parseable HTML", async () => {
    const result = await fetchMagmaVolcanoes({
      fetchImpl: (async () =>
        new Response(SAMPLE_MAGMA_HTML, { status: 200 })) as unknown as typeof fetch,
      now: () => Date.parse("2026-12-17T02:30:00.000Z"),
    });
    expect(result.live).toBe(true);
    expect(result.error).toBeNull();
    expect(result.volcanoes).toHaveLength(69);
    expect(result.counts.awas).toBe(1);
    expect(result.updatedAt).toBe("2026-12-17T02:30:00.000Z");
  });

  it("falls back gracefully to baseline catalog (live: false) on HTTP or network error", async () => {
    const httpErr = await fetchMagmaVolcanoes({
      fetchImpl: (async () =>
        new Response("error", { status: 503 })) as unknown as typeof fetch,
    });
    expect(httpErr.live).toBe(false);
    expect(httpErr.volcanoes).toHaveLength(69);
    expect(httpErr.error).toContain("503");

    const netErr = await fetchMagmaVolcanoes({
      fetchImpl: (async () => {
        throw new Error("ECONNRESET");
      }) as unknown as typeof fetch,
    });
    expect(netErr.live).toBe(false);
    expect(netErr.volcanoes).toHaveLength(69);
    expect(netErr.error).toContain("ECONNRESET");
  });
});
