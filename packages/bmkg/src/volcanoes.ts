import {
  MAGMA_VOLCANO_STATUS_URL,
  type VolcanoAlertLevel,
  type VolcanoItem,
  type VolcanoStatusLabel,
} from "@indoquake/shared";
import { FETCH_TIMEOUT_MS } from "./client";

const VOLCANO_USER_AGENT =
  "Indoquake/0.3 (monitoring gempa & gunung api Indonesia; PVMBG/MAGMA)";

export const MAGMA_ATTRIBUTION =
  "PVMBG — Pusat Vulkanologi dan Mitigasi Bencana Geologi (MAGMA Indonesia, Kementerian ESDM)";

export interface VolcanoCatalogEntry {
  slug: string;
  name: string;
  province: string;
  latitude: number;
  longitude: number;
  elevationM: number;
  region: string;
  defaultLevel: VolcanoAlertLevel;
}

/**
 * Verified catalog of all 69 Indonesian active volcanoes monitored by PVMBG (MAGMA Indonesia).
 * Coordinates (WGS84) and summit elevations (m asl; 0 for submarine Hobal) are static baselines;
 * live alert levels are overlaid from MAGMA Indonesia when reachable.
 */
export const VOLCANO_CATALOG: readonly VolcanoCatalogEntry[] = [
  { slug: "awu", name: "Awu", province: "Sulawesi Utara", latitude: 3.67, longitude: 125.5, elevationM: 1320, region: "Kepulauan Sangihe", defaultLevel: 3 },
  { slug: "merapi", name: "Merapi", province: "DI Yogyakarta & Jawa Tengah", latitude: -7.5414, longitude: 110.4461, elevationM: 2968, region: "Jawa", defaultLevel: 3 },
  { slug: "semeru", name: "Semeru", province: "Jawa Timur", latitude: -8.1078, longitude: 112.9219, elevationM: 3676, region: "Jawa", defaultLevel: 3 },
  { slug: "anak-krakatau", name: "Anak Krakatau", province: "Lampung", latitude: -6.102, longitude: 105.423, elevationM: 157, region: "Selat Sunda", defaultLevel: 2 },
  { slug: "anak-ranakah", name: "Anak Ranakah", province: "Nusa Tenggara Timur", latitude: -8.62, longitude: 120.52, elevationM: 2350, region: "Nusa Tenggara", defaultLevel: 2 },
  { slug: "banda-api", name: "Banda Api", province: "Maluku", latitude: -4.523, longitude: 129.881, elevationM: 640, region: "Maluku", defaultLevel: 2 },
  { slug: "bromo", name: "Bromo", province: "Jawa Timur", latitude: -7.9417, longitude: 112.95, elevationM: 2329, region: "Jawa", defaultLevel: 2 },
  { slug: "dempo", name: "Dempo", province: "Sumatera Selatan", latitude: -4.0158, longitude: 103.1283, elevationM: 3173, region: "Sumatera", defaultLevel: 2 },
  { slug: "dukono", name: "Dukono", province: "Maluku Utara", latitude: 1.6992, longitude: 127.8783, elevationM: 1229, region: "Halmahera", defaultLevel: 2 },
  { slug: "gamalama", name: "Gamalama", province: "Maluku Utara", latitude: 0.8092, longitude: 127.3333, elevationM: 1715, region: "Halmahera", defaultLevel: 2 },
  { slug: "gamkonora", name: "Gamkonora", province: "Maluku Utara", latitude: 1.3783, longitude: 127.5342, elevationM: 1635, region: "Halmahera", defaultLevel: 2 },
  { slug: "ibu", name: "Ibu", province: "Maluku Utara", latitude: 1.488, longitude: 127.63, elevationM: 1325, region: "Halmahera", defaultLevel: 2 },
  { slug: "ili-lewotolok", name: "Ili Lewotolok", province: "Nusa Tenggara Timur", latitude: -8.272, longitude: 123.505, elevationM: 1423, region: "Nusa Tenggara", defaultLevel: 2 },
  { slug: "iya", name: "Iya", province: "Nusa Tenggara Timur", latitude: -8.897, longitude: 121.645, elevationM: 637, region: "Nusa Tenggara", defaultLevel: 2 },
  { slug: "karangetang", name: "Karangetang", province: "Sulawesi Utara", latitude: 2.7778, longitude: 125.4075, elevationM: 1784, region: "Kepulauan Sangihe", defaultLevel: 2 },
  { slug: "kerinci", name: "Kerinci", province: "Jambi & Sumatera Barat", latitude: -1.6967, longitude: 101.2656, elevationM: 3805, region: "Sumatera", defaultLevel: 2 },
  { slug: "lewotobi-laki-laki", name: "Lewotobi Laki-laki", province: "Nusa Tenggara Timur", latitude: -8.5389, longitude: 122.7682, elevationM: 1584, region: "Nusa Tenggara", defaultLevel: 2 },
  { slug: "lokon", name: "Lokon", province: "Sulawesi Utara", latitude: 1.3583, longitude: 124.7917, elevationM: 1580, region: "Sulawesi", defaultLevel: 2 },
  { slug: "marapi", name: "Marapi", province: "Sumatera Barat", latitude: -0.38, longitude: 100.4742, elevationM: 2891, region: "Sumatera", defaultLevel: 2 },
  { slug: "raung", name: "Raung", province: "Jawa Timur", latitude: -8.125, longitude: 114.0417, elevationM: 3332, region: "Jawa", defaultLevel: 2 },
  { slug: "rinjani", name: "Rinjani", province: "Nusa Tenggara Barat", latitude: -8.4144, longitude: 116.4598, elevationM: 3726, region: "Nusa Tenggara", defaultLevel: 2 },
  { slug: "sangeangapi", name: "Sangeangapi", province: "Nusa Tenggara Barat", latitude: -8.1967, longitude: 119.07, elevationM: 1949, region: "Nusa Tenggara", defaultLevel: 2 },
  { slug: "sinabung", name: "Sinabung", province: "Sumatera Utara", latitude: 3.17, longitude: 98.392, elevationM: 2460, region: "Sumatera", defaultLevel: 2 },
  { slug: "slamet", name: "Slamet", province: "Jawa Tengah", latitude: -7.2392, longitude: 109.22, elevationM: 3428, region: "Jawa", defaultLevel: 2 },
  { slug: "soputan", name: "Soputan", province: "Sulawesi Utara", latitude: 1.108, longitude: 124.73, elevationM: 1785, region: "Sulawesi", defaultLevel: 2 },
  { slug: "sorikmarapi", name: "Sorikmarapi", province: "Sumatera Utara", latitude: 0.686, longitude: 99.539, elevationM: 2145, region: "Sumatera", defaultLevel: 2 },
  { slug: "tambora", name: "Tambora", province: "Nusa Tenggara Barat", latitude: -8.25, longitude: 118.0, elevationM: 2850, region: "Nusa Tenggara", defaultLevel: 2 },
  { slug: "agung", name: "Agung", province: "Bali", latitude: -8.3408, longitude: 115.5033, elevationM: 3031, region: "Bali", defaultLevel: 1 },
  { slug: "ambang", name: "Ambang", province: "Sulawesi Utara", latitude: 0.75, longitude: 124.42, elevationM: 1795, region: "Sulawesi", defaultLevel: 1 },
  { slug: "arjuno-welirang", name: "Arjuno Welirang", province: "Jawa Timur", latitude: -7.7644, longitude: 112.5894, elevationM: 3339, region: "Jawa", defaultLevel: 1 },
  { slug: "batur", name: "Batur", province: "Bali", latitude: -8.2389, longitude: 115.3775, elevationM: 1717, region: "Bali", defaultLevel: 1 },
  { slug: "batutara", name: "Batutara", province: "Nusa Tenggara Timur", latitude: -7.791, longitude: 123.585, elevationM: 748, region: "Nusa Tenggara", defaultLevel: 1 },
  { slug: "bur-ni-telong", name: "Bur Ni Telong", province: "Aceh", latitude: 4.769, longitude: 96.821, elevationM: 2624, region: "Sumatera", defaultLevel: 1 },
  { slug: "ciremai", name: "Ciremai", province: "Jawa Barat", latitude: -6.892, longitude: 108.4, elevationM: 3078, region: "Jawa", defaultLevel: 1 },
  { slug: "colo", name: "Colo", province: "Sulawesi Tengah", latitude: -0.17, longitude: 121.608, elevationM: 507, region: "Sulawesi", defaultLevel: 1 },
  { slug: "dieng", name: "Dieng", province: "Jawa Tengah", latitude: -7.2, longitude: 109.9, elevationM: 2565, region: "Jawa", defaultLevel: 1 },
  { slug: "ebulobo", name: "Ebulobo", province: "Nusa Tenggara Timur", latitude: -8.82, longitude: 121.18, elevationM: 2124, region: "Nusa Tenggara", defaultLevel: 1 },
  { slug: "egon", name: "Egon", province: "Nusa Tenggara Timur", latitude: -8.6667, longitude: 122.45, elevationM: 1703, region: "Nusa Tenggara", defaultLevel: 1 },
  { slug: "galunggung", name: "Galunggung", province: "Jawa Barat", latitude: -7.2567, longitude: 108.0771, elevationM: 2168, region: "Jawa", defaultLevel: 1 },
  { slug: "gede", name: "Gede", province: "Jawa Barat", latitude: -6.78, longitude: 106.98, elevationM: 2958, region: "Jawa", defaultLevel: 1 },
  { slug: "guntur", name: "Guntur", province: "Jawa Barat", latitude: -7.143, longitude: 107.84, elevationM: 2249, region: "Jawa", defaultLevel: 1 },
  { slug: "hobal", name: "Hobal", province: "Nusa Tenggara Timur", latitude: -8.55, longitude: 123.62, elevationM: 0, region: "Nusa Tenggara", defaultLevel: 1 },
  { slug: "ijen", name: "Ijen", province: "Jawa Timur", latitude: -8.0628, longitude: 114.2619, elevationM: 2386, region: "Jawa", defaultLevel: 1 },
  { slug: "ile-werung", name: "Ile Werung", province: "Nusa Tenggara Timur", latitude: -8.54, longitude: 123.59, elevationM: 1018, region: "Nusa Tenggara", defaultLevel: 1 },
  { slug: "ili-boleng", name: "Ili Boleng", province: "Nusa Tenggara Timur", latitude: -8.344, longitude: 123.252, elevationM: 1659, region: "Nusa Tenggara", defaultLevel: 1 },
  { slug: "inielika", name: "Inielika", province: "Nusa Tenggara Timur", latitude: -8.73, longitude: 120.98, elevationM: 1559, region: "Nusa Tenggara", defaultLevel: 1 },
  { slug: "inierie", name: "Inierie", province: "Nusa Tenggara Timur", latitude: -8.875, longitude: 120.95, elevationM: 2245, region: "Nusa Tenggara", defaultLevel: 1 },
  { slug: "kaba", name: "Kaba", province: "Bengkulu", latitude: -3.52, longitude: 102.62, elevationM: 1952, region: "Sumatera", defaultLevel: 1 },
  { slug: "kelimutu", name: "Kelimutu", province: "Nusa Tenggara Timur", latitude: -8.77, longitude: 121.82, elevationM: 1639, region: "Nusa Tenggara", defaultLevel: 1 },
  { slug: "kelud", name: "Kelud", province: "Jawa Timur", latitude: -7.93, longitude: 112.308, elevationM: 1731, region: "Jawa", defaultLevel: 1 },
  { slug: "kie-besi", name: "Kie Besi", province: "Maluku Utara", latitude: 0.3333, longitude: 127.3667, elevationM: 1357, region: "Halmahera", defaultLevel: 1 },
  { slug: "lamongan", name: "Lamongan", province: "Jawa Timur", latitude: -7.979, longitude: 113.342, elevationM: 1651, region: "Jawa", defaultLevel: 1 },
  { slug: "lereboleng", name: "Lereboleng", province: "Nusa Tenggara Timur", latitude: -8.365, longitude: 122.833, elevationM: 1095, region: "Nusa Tenggara", defaultLevel: 1 },
  { slug: "lewotobi-perempuan", name: "Lewotobi Perempuan", province: "Nusa Tenggara Timur", latitude: -8.5527, longitude: 122.7785, elevationM: 1703, region: "Nusa Tenggara", defaultLevel: 1 },
  { slug: "mahawu", name: "Mahawu", province: "Sulawesi Utara", latitude: 1.358, longitude: 124.858, elevationM: 1324, region: "Sulawesi", defaultLevel: 1 },
  { slug: "papandayan", name: "Papandayan", province: "Jawa Barat", latitude: -7.32, longitude: 107.73, elevationM: 2665, region: "Jawa", defaultLevel: 1 },
  { slug: "peut-sague", name: "Peut Sague", province: "Aceh", latitude: 4.914, longitude: 96.329, elevationM: 2801, region: "Sumatera", defaultLevel: 1 },
  { slug: "rokatenda", name: "Rokatenda", province: "Nusa Tenggara Timur", latitude: -8.3292, longitude: 121.7103, elevationM: 875, region: "Nusa Tenggara", defaultLevel: 1 },
  { slug: "ruang", name: "Ruang", province: "Sulawesi Utara", latitude: 2.305, longitude: 125.365, elevationM: 725, region: "Kepulauan Sangihe", defaultLevel: 1 },
  { slug: "salak", name: "Salak", province: "Jawa Barat", latitude: -6.7158, longitude: 106.7336, elevationM: 2211, region: "Jawa", defaultLevel: 1 },
  { slug: "seulawah-agam", name: "Seulawah Agam", province: "Aceh", latitude: 5.4475, longitude: 95.6558, elevationM: 1810, region: "Sumatera", defaultLevel: 1 },
  { slug: "sirung", name: "Sirung", province: "Nusa Tenggara Timur", latitude: -8.508, longitude: 124.13, elevationM: 862, region: "Nusa Tenggara", defaultLevel: 1 },
  { slug: "sumbing", name: "Sumbing", province: "Jawa Tengah", latitude: -7.385, longitude: 110.0725, elevationM: 3371, region: "Jawa", defaultLevel: 1 },
  { slug: "sundoro", name: "Sundoro", province: "Jawa Tengah", latitude: -7.3008, longitude: 109.9962, elevationM: 3136, region: "Jawa", defaultLevel: 1 },
  { slug: "talang", name: "Talang", province: "Sumatera Barat", latitude: -0.9783, longitude: 100.6794, elevationM: 2597, region: "Sumatera", defaultLevel: 1 },
  { slug: "tandikat", name: "Tandikat", province: "Sumatera Barat", latitude: -0.433, longitude: 100.317, elevationM: 2438, region: "Sumatera", defaultLevel: 1 },
  { slug: "tangkoko", name: "Tangkoko", province: "Sulawesi Utara", latitude: 1.518, longitude: 125.185, elevationM: 1149, region: "Sulawesi", defaultLevel: 1 },
  { slug: "tangkuban-parahu", name: "Tangkuban Parahu", province: "Jawa Barat", latitude: -6.77, longitude: 107.6, elevationM: 2084, region: "Jawa", defaultLevel: 1 },
  { slug: "wurlali", name: "Wurlali", province: "Maluku", latitude: -7.125, longitude: 128.675, elevationM: 868, region: "Maluku", defaultLevel: 1 },
] as const;

export function volcanoStatusLabel(level: VolcanoAlertLevel): VolcanoStatusLabel {
  switch (level) {
    case 4:
      return "Awas";
    case 3:
      return "Siaga";
    case 2:
      return "Waspada";
    case 1:
      return "Normal";
  }
}

const ROMAN_TO_LEVEL: Record<string, VolcanoAlertLevel> = {
  IV: 4,
  III: 3,
  II: 2,
  I: 1,
};

const NAME_ALIASES: Record<string, string> = {
  ilelewotolok: "ililewotolok",
  iliwerung: "ilewerung",
  iliboleng: "iliboleng",
  sangeangapi: "sangeangapi",
  sorikmarapi: "sorikmarapi",
  leroboleng: "lereboleng",
  peuetsagoe: "peutsague",
  peuetsague: "peutsague",
  tangkubanperahu: "tangkubanparahu",
  sindoro: "sundoro",
  cereme: "ciremai",
  paluweh: "rokatenda",
  makian: "kiebesi",
  anakkrakatoa: "anakkrakatau",
};

function normalizeVolcanoKey(name: string): string {
  const cleaned = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/^(gunung|g\.|mt\.?|mount)\s+/i, "")
    .replace(/[^a-z0-9]/g, "");
  return NAME_ALIASES[cleaned] ?? cleaned;
}

export interface MagmaAlertEntry {
  name: string;
  province: string;
  level: VolcanoAlertLevel;
  status: VolcanoStatusLabel;
  reportUrl: string | null;
}

function decodeHtml(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ");
}

/**
 * Parses the MAGMA Indonesia `/v1/gunung-api/tingkat-aktivitas` HTML table into live alert entries.
 * Resilient to whitespace, missing tbody, or empty Level IV rows ("Tidak ada gunung api ...").
 */
export function parseMagmaAlertHtml(html: string): MagmaAlertEntry[] {
  if (typeof html !== "string" || html.trim() === "") return [];
  const tbodyMatch = /<tbody\b[^>]*>([\s\S]*?)<\/tbody>/i.exec(html);
  const scope = tbodyMatch?.[1] ?? html;

  const entries: MagmaAlertEntry[] = [];
  let currentLevel: VolcanoAlertLevel | null = null;

  for (const trMatch of scope.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const rowHtml = trMatch[1] ?? "";
    const levelMatch = /Level\s+(IV|III|II|I)\s*\(\s*(Awas|Siaga|Waspada|Normal)\s*\)/i.exec(
      rowHtml,
    );
    if (levelMatch?.[1]) {
      currentLevel = ROMAN_TO_LEVEL[levelMatch[1].toUpperCase()] ?? null;
    }
    if (currentLevel === null) continue;

    for (const tdMatch of rowHtml.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)) {
      const cellHtml = tdMatch[1] ?? "";
      if (/Level\s+(IV|III|II|I)\s*\(/i.test(cellHtml)) continue;

      const linkMatch = /<a\s+[^>]*href="([^"]+)"/i.exec(cellHtml);
      const rawHref = linkMatch?.[1]?.trim() ?? "";
      const reportUrl =
        rawHref.startsWith("https://") || rawHref.startsWith("http://")
          ? rawHref
          : null;

      // Strip the anchor ("Lihat laporan") and tags before parsing "Name - Province".
      const beforeLink = cellHtml.replace(/<a\b[\s\S]*?<\/a>/gi, "");
      const text = decodeHtml(beforeLink.replace(/<[^>]+>/g, " "))
        .replace(/\s+/g, " ")
        .trim();

      if (text === "" || /^\d+$/.test(text)) continue;
      if (/^tidak ada gunung api/i.test(text)) continue;

      const sepIdx = text.lastIndexOf(" - ");
      if (sepIdx <= 0) continue;

      const name = text.slice(0, sepIdx).trim();
      const province = text.slice(sepIdx + 3).trim();
      if (name === "") continue;

      entries.push({
        name,
        province,
        level: currentLevel,
        status: volcanoStatusLabel(currentLevel),
        reportUrl,
      });
    }
  }
  return entries;
}

/** Overlays live MAGMA alert statuses onto the 69-volcano verified catalog, sorted by alert level desc then name. */
export function mergeVolcanoCatalog(
  liveEntries: readonly MagmaAlertEntry[],
  updatedAt = new Date().toISOString(),
): VolcanoItem[] {
  const byKey = new Map<string, MagmaAlertEntry>();
  for (const entry of liveEntries) {
    byKey.set(normalizeVolcanoKey(entry.name), entry);
  }

  const merged: VolcanoItem[] = VOLCANO_CATALOG.map((base) => {
    const live = byKey.get(normalizeVolcanoKey(base.name));
    const level: VolcanoAlertLevel = live ? live.level : base.defaultLevel;
    return {
      slug: base.slug,
      name: base.name,
      province: base.province,
      latitude: base.latitude,
      longitude: base.longitude,
      elevationM: base.elevationM,
      level,
      status: volcanoStatusLabel(level),
      region: base.region,
      updatedAt,
      reportUrl: live?.reportUrl ?? null,
    };
  });

  merged.sort((a, b) => b.level - a.level || a.name.localeCompare(b.name, "id"));
  return merged;
}

export interface VolcanoLevelCounts {
  awas: number;
  siaga: number;
  waspada: number;
  normal: number;
}

export function countVolcanoLevels(
  volcanoes: readonly VolcanoItem[],
): VolcanoLevelCounts {
  const counts: VolcanoLevelCounts = { awas: 0, siaga: 0, waspada: 0, normal: 0 };
  for (const v of volcanoes) {
    if (v.level === 4) counts.awas += 1;
    else if (v.level === 3) counts.siaga += 1;
    else if (v.level === 2) counts.waspada += 1;
    else counts.normal += 1;
  }
  return counts;
}

export interface FetchMagmaVolcanoesOptions {
  url?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export interface FetchMagmaVolcanoesResult {
  volcanoes: VolcanoItem[];
  live: boolean;
  updatedAt: string;
  counts: VolcanoLevelCounts;
  source: string;
  error: string | null;
}

/**
 * Fetches live PVMBG/MAGMA Indonesia volcano alert statuses and overlays them onto the 69-volcano catalog.
 * Never throws: if MAGMA is unreachable or unparseable, falls back gracefully to the baseline catalog (`live: false`).
 */
export async function fetchMagmaVolcanoes(
  options: FetchMagmaVolcanoesOptions = {},
): Promise<FetchMagmaVolcanoesResult> {
  const updatedAt = new Date(options.now?.() ?? Date.now()).toISOString();
  const url = options.url ?? MAGMA_VOLCANO_STATUS_URL;
  try {
    const response = await (options.fetchImpl ?? fetch)(url, {
      headers: {
        "user-agent": VOLCANO_USER_AGENT,
        accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
      },
      signal: AbortSignal.timeout(options.timeoutMs ?? FETCH_TIMEOUT_MS),
    });
    if (!response.ok) {
      await response.body?.cancel();
      const volcanoes = mergeVolcanoCatalog([], updatedAt);
      return {
        volcanoes,
        live: false,
        updatedAt,
        counts: countVolcanoLevels(volcanoes),
        source: MAGMA_ATTRIBUTION,
        error: `MAGMA HTTP ${response.status}`,
      };
    }
    const html = await response.text();
    const parsed = parseMagmaAlertHtml(html);
    if (parsed.length === 0) {
      const volcanoes = mergeVolcanoCatalog([], updatedAt);
      return {
        volcanoes,
        live: false,
        updatedAt,
        counts: countVolcanoLevels(volcanoes),
        source: MAGMA_ATTRIBUTION,
        error: "MAGMA HTML tidak memuat daftar tingkat aktivitas",
      };
    }
    const volcanoes = mergeVolcanoCatalog(parsed, updatedAt);
    return {
      volcanoes,
      live: true,
      updatedAt,
      counts: countVolcanoLevels(volcanoes),
      source: MAGMA_ATTRIBUTION,
      error: null,
    };
  } catch (error) {
    const volcanoes = mergeVolcanoCatalog([], updatedAt);
    return {
      volcanoes,
      live: false,
      updatedAt,
      counts: countVolcanoLevels(volcanoes),
      source: MAGMA_ATTRIBUTION,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
