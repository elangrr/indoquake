import {
  EMSC_FDSN_URL,
  GFZ_FDSN_URL,
  INATEWS_LIVE_URL,
  INDONESIA_BBOX,
  USGS_FDSN_URL,
  type FeedName,
} from "@indoquake/shared";
import {
  BmkgHttpError,
  FETCH_TIMEOUT_MS,
  fetchBmkgFeed,
  parseRetryAfter,
} from "./client";
import { agencyOfFeed, eventKeyFor } from "./dedup";
import {
  DEPTH_RANGE_KM,
  MAGNITUDE_RANGE,
  classifyTsunamiPotential,
  parseFeedPayload,
  parseLatitude,
  parseLongitude,
  type ParsedFeed,
} from "./parse";
import type { BmkgFeedName, NormalizedEarthquake } from "./types";

const MULTI_SOURCE_USER_AGENT =
  "Indoquake/0.3 (monitoring gempa Indonesia; multi-source)";
const WIB_OFFSET_MS = 7 * 3_600_000;
const DEFAULT_FDSN_LIMIT = 50;

const WIB_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "Mei",
  "Jun",
  "Jul",
  "Agu",
  "Sep",
  "Okt",
  "Nov",
  "Des",
] as const;

function inRange(value: number, min: number, max: number): boolean {
  return value >= min && value <= max;
}

/** True when coordinates fall within the Indonesian monitoring bounding box. */
export function isWithinIndonesiaBbox(
  latitude: number,
  longitude: number,
): boolean {
  return (
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= INDONESIA_BBOX.minLat &&
    latitude <= INDONESIA_BBOX.maxLat &&
    longitude >= INDONESIA_BBOX.minLon &&
    longitude <= INDONESIA_BBOX.maxLon
  );
}

/** Formats a UTC Date in Indonesian WIB (UTC+7), e.g. "17 Des 2026 09:07:23 WIB". */
export function formatWibDateTime(date: Date): string {
  const wib = new Date(date.getTime() + WIB_OFFSET_MS);
  const dd = String(wib.getUTCDate()).padStart(2, "0");
  const mon = WIB_MONTHS[wib.getUTCMonth()] ?? "Jan";
  const yyyy = wib.getUTCFullYear();
  const hh = String(wib.getUTCHours()).padStart(2, "0");
  const mm = String(wib.getUTCMinutes()).padStart(2, "0");
  const ss = String(wib.getUTCSeconds()).padStart(2, "0");
  return `${dd} ${mon} ${yyyy} ${hh}:${mm}:${ss} WIB`;
}

/**
 * Parses epoch ms, InaTEWS ("2026/12/17  02:07:23.680"), GFZ ("2026-12-16T02:36:46.39"),
 * or full ISO 8601 strings strictly as UTC when no explicit timezone suffix is present.
 */
export function parseUtcTimestamp(raw: unknown): Date | null {
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return null;
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed === "") return null;

  // Normalize "YYYY/MM/DD  HH:MM:SS(.fff)" or "YYYY-MM-DD HH:MM:SS(.fff)" to ISO UTC.
  const slashOrSpace =
    /^(\d{4})[/-](\d{2})[/-](\d{2})(?:[T\s]+)(\d{2}:\d{2}:\d{2}(?:\.\d+)?)(Z|[+-]\d{2}:?\d{2})?$/i.exec(
      trimmed,
    );
  if (slashOrSpace) {
    const [, y, m, d, time, tz] = slashOrSpace;
    const iso = `${y}-${m}-${d}T${time}${tz ?? "Z"}`;
    const parsed = new Date(iso);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code)));
}

function xmlTag(block: string, tag: string): string | undefined {
  const match = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i").exec(
    block,
  );
  if (!match?.[1]) return undefined;
  return decodeXmlEntities(match[1]).trim();
}

function parseCoordNumber(
  raw: string | undefined,
  fallback: (v: string | undefined) => number | null,
  limit: number,
): number | null {
  if (!raw) return null;
  const num = Number.parseFloat(raw.replace(",", "."));
  if (
    /^\s*-?\d+(?:[.,]\d+)?\s*$/.test(raw) &&
    Number.isFinite(num) &&
    inRange(num, -limit, limit)
  ) {
    return num;
  }
  return fallback(raw);
}

/**
 * Parses BMKG InaTEWS live XML (`live30event.xml`) into Indonesia-bounded NormalizedEarthquake records.
 * InaTEWS is an official BMKG feed; if `<potensi>` is present, tsunami status is classified from it.
 */
export function parseInatewsXml(xml: string): ParsedFeed {
  const parsed: ParsedFeed = {
    events: [],
    skipped: 0,
    skipReasons: [],
    warnings: [],
  };
  if (typeof xml !== "string" || xml.trim() === "") return parsed;

  const blocks = xml.matchAll(/<gempa\b[^>]*>([\s\S]*?)<\/gempa>/gi);
  for (const match of blocks) {
    const block = match[1] ?? "";
    const eventTime = parseUtcTimestamp(xmlTag(block, "waktu"));
    if (!eventTime) {
      parsed.skipped += 1;
      parsed.skipReasons.push("invalid_datetime");
      continue;
    }

    const latitude = parseCoordNumber(
      xmlTag(block, "lintang"),
      parseLatitude,
      90,
    );
    const longitude = parseCoordNumber(
      xmlTag(block, "bujur"),
      parseLongitude,
      180,
    );
    if (latitude === null || longitude === null) {
      parsed.skipped += 1;
      parsed.skipReasons.push("invalid_coordinates");
      continue;
    }
    if (!isWithinIndonesiaBbox(latitude, longitude)) {
      parsed.skipped += 1;
      parsed.skipReasons.push("outside_indonesia_bbox");
      continue;
    }

    const rawMag = xmlTag(block, "mag");
    const magnitude = rawMag ? Number.parseFloat(rawMag.replace(",", ".")) : NaN;
    if (
      !Number.isFinite(magnitude) ||
      !inRange(magnitude, MAGNITUDE_RANGE.min, MAGNITUDE_RANGE.max)
    ) {
      parsed.skipped += 1;
      parsed.skipReasons.push("invalid_magnitude");
      continue;
    }

    const rawDepth = xmlTag(block, "dalam");
    const depthNum = rawDepth
      ? Number.parseFloat(rawDepth.replace(",", "."))
      : NaN;
    const depthKm = Number.isFinite(depthNum) ? Math.abs(depthNum) : NaN;
    if (
      !Number.isFinite(depthKm) ||
      !inRange(depthKm, DEPTH_RANGE_KM.min, DEPTH_RANGE_KM.max)
    ) {
      parsed.skipped += 1;
      parsed.skipReasons.push("invalid_depth");
      continue;
    }

    const eventTimeUtc = eventTime.toISOString();
    const potensi = xmlTag(block, "potensi") ?? null;
    const externalId = xmlTag(block, "eventid") ?? null;
    const regionName = xmlTag(block, "area") ?? "";

    parsed.events.push({
      eventKey: eventKeyFor({ eventTimeUtc, latitude, longitude }),
      feed: "inatews",
      eventTimeUtc,
      eventTimeWib: formatWibDateTime(eventTime),
      latitude,
      longitude,
      depthKm,
      magnitude,
      regionName,
      potentialText: potensi,
      tsunamiPotential: classifyTsunamiPotential(potensi),
      feltText: null,
      feltReports: [],
      shakemapUrl: null,
      source: "InaTEWS",
      magType: null,
      externalId,
    });
  }
  return parsed;
}

/**
 * Parses USGS ComCat GeoJSON FeatureCollection into NormalizedEarthquake records.
 * Safety rule: USGS is a secondary agency and ALWAYS emits `tsunamiPotential: null` and `potentialText: null`.
 */
export function parseUsgsGeoJson(payload: unknown): ParsedFeed {
  const parsed: ParsedFeed = {
    events: [],
    skipped: 0,
    skipReasons: [],
    warnings: [],
  };
  const features = (payload as { features?: unknown } | null)?.features;
  if (!Array.isArray(features)) return parsed;

  for (const item of features) {
    const feature = item as {
      id?: unknown;
      properties?: Record<string, unknown>;
      geometry?: { coordinates?: unknown };
    };
    const props = feature?.properties;
    const coords = feature?.geometry?.coordinates;
    if (!props || !Array.isArray(coords) || coords.length < 3) {
      parsed.skipped += 1;
      parsed.skipReasons.push("invalid_feature");
      continue;
    }

    if (
      typeof props.type === "string" &&
      props.type.trim() !== "" &&
      props.type.toLowerCase() !== "earthquake"
    ) {
      parsed.skipped += 1;
      parsed.skipReasons.push("non_earthquake");
      continue;
    }

    const eventTime = parseUtcTimestamp(props.time);
    if (!eventTime) {
      parsed.skipped += 1;
      parsed.skipReasons.push("invalid_datetime");
      continue;
    }

    const longitude = Number(coords[0]);
    const latitude = Number(coords[1]);
    if (
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      !inRange(latitude, -90, 90) ||
      !inRange(longitude, -180, 180)
    ) {
      parsed.skipped += 1;
      parsed.skipReasons.push("invalid_coordinates");
      continue;
    }
    if (!isWithinIndonesiaBbox(latitude, longitude)) {
      parsed.skipped += 1;
      parsed.skipReasons.push("outside_indonesia_bbox");
      continue;
    }

    const magnitude =
      typeof props.mag === "number" ? props.mag : Number(props.mag ?? NaN);
    if (
      !Number.isFinite(magnitude) ||
      !inRange(magnitude, MAGNITUDE_RANGE.min, MAGNITUDE_RANGE.max)
    ) {
      parsed.skipped += 1;
      parsed.skipReasons.push("invalid_magnitude");
      continue;
    }

    const rawDepth = Number(coords[2]);
    const depthKm =
      Number.isFinite(rawDepth) && rawDepth >= -5 && rawDepth < 0
        ? 0
        : rawDepth;
    if (
      !Number.isFinite(depthKm) ||
      !inRange(depthKm, DEPTH_RANGE_KM.min, DEPTH_RANGE_KM.max)
    ) {
      parsed.skipped += 1;
      parsed.skipReasons.push("invalid_depth");
      continue;
    }

    const eventTimeUtc = eventTime.toISOString();
    const magType =
      typeof props.magType === "string" && props.magType.trim() !== ""
        ? props.magType.trim()
        : null;
    const externalId =
      typeof feature.id === "string" && feature.id.trim() !== ""
        ? feature.id.trim()
        : null;
    const regionName =
      typeof props.place === "string" ? props.place.trim() : "";

    parsed.events.push({
      eventKey: eventKeyFor({ eventTimeUtc, latitude, longitude }),
      feed: "usgs",
      eventTimeUtc,
      eventTimeWib: formatWibDateTime(eventTime),
      latitude,
      longitude,
      depthKm,
      magnitude,
      regionName,
      potentialText: null,
      tsunamiPotential: null,
      feltText: null,
      feltReports: [],
      shakemapUrl: null,
      source: "USGS",
      magType,
      externalId,
    });
  }
  return parsed;
}

type FeatureValidation =
  | { ok: true; event: NormalizedEarthquake }
  | { ok: false; reason: string };

function validateEmscFeature(item: unknown): FeatureValidation {
  const feature = item as {
    id?: unknown;
    properties?: Record<string, unknown>;
    geometry?: { coordinates?: unknown };
  };
  const props = feature?.properties;
  if (!props || typeof props !== "object") {
    return { ok: false, reason: "invalid_feature" };
  }

  const eventTime = parseUtcTimestamp(props.time);
  if (!eventTime) return { ok: false, reason: "invalid_datetime" };

  const coords = Array.isArray(feature?.geometry?.coordinates)
    ? feature.geometry.coordinates
    : null;
  const longitude =
    coords && coords.length >= 2 ? Number(coords[0]) : Number(props.lon ?? NaN);
  const latitude =
    coords && coords.length >= 2 ? Number(coords[1]) : Number(props.lat ?? NaN);
  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    !inRange(latitude, -90, 90) ||
    !inRange(longitude, -180, 180)
  ) {
    return { ok: false, reason: "invalid_coordinates" };
  }
  if (!isWithinIndonesiaBbox(latitude, longitude)) {
    return { ok: false, reason: "outside_indonesia_bbox" };
  }

  const magnitude =
    typeof props.mag === "number" ? props.mag : Number(props.mag ?? NaN);
  if (
    !Number.isFinite(magnitude) ||
    !inRange(magnitude, MAGNITUDE_RANGE.min, MAGNITUDE_RANGE.max)
  ) {
    return { ok: false, reason: "invalid_magnitude" };
  }

  // EMSC geometry.coordinates[2] is often negative depth (e.g. -10.0); normalize with Math.abs.
  const rawDepth =
    typeof props.depth === "number" && Number.isFinite(props.depth)
      ? props.depth
      : coords && coords.length >= 3
        ? Number(coords[2])
        : NaN;
  const depthKm = Number.isFinite(rawDepth) ? Math.abs(rawDepth) : NaN;
  if (
    !Number.isFinite(depthKm) ||
    !inRange(depthKm, DEPTH_RANGE_KM.min, DEPTH_RANGE_KM.max)
  ) {
    return { ok: false, reason: "invalid_depth" };
  }

  const eventTimeUtc = eventTime.toISOString();
  const rawMagType = props.magtype ?? props.magType;
  const magType =
    typeof rawMagType === "string" && rawMagType.trim() !== ""
      ? rawMagType.trim()
      : null;
  const rawId = props.unid ?? feature.id ?? props.source_id;
  const externalId =
    typeof rawId === "string" && rawId.trim() !== ""
      ? rawId.trim()
      : typeof rawId === "number"
        ? String(rawId)
        : null;
  const regionName =
    typeof props.flynn_region === "string"
      ? props.flynn_region.trim()
      : typeof props.place === "string"
        ? props.place.trim()
        : "";

  return {
    ok: true,
    event: {
      eventKey: eventKeyFor({ eventTimeUtc, latitude, longitude }),
      feed: "emsc",
      eventTimeUtc,
      eventTimeWib: formatWibDateTime(eventTime),
      latitude,
      longitude,
      depthKm,
      magnitude,
      regionName,
      potentialText: null,
      tsunamiPotential: null,
      feltText: null,
      feltReports: [],
      shakemapUrl: null,
      source: "EMSC",
      magType,
      externalId,
    },
  };
}

/**
 * Parses EMSC SeismicPortal GeoJSON FeatureCollection into NormalizedEarthquake records.
 * Safety rule: EMSC is a secondary agency and ALWAYS emits `tsunamiPotential: null` and `potentialText: null`.
 */
export function parseEmscGeoJson(payload: unknown): ParsedFeed {
  const parsed: ParsedFeed = {
    events: [],
    skipped: 0,
    skipReasons: [],
    warnings: [],
  };
  const features = (payload as { features?: unknown } | null)?.features;
  if (!Array.isArray(features)) return parsed;

  for (const item of features) {
    const result = validateEmscFeature(item);
    if (result.ok) {
      parsed.events.push(result.event);
    } else {
      parsed.skipped += 1;
      parsed.skipReasons.push(result.reason);
    }
  }
  return parsed;
}

/**
 * Parses a single EMSC SeismicPortal WebSocket push frame (`{ action: "create"|"update", data: Feature }`).
 * Returns null for malformed JSON, non-create/update actions, invalid features, or events outside INDONESIA_BBOX.
 */
export function parseEmscWsMessage(raw: string): NormalizedEarthquake | null {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const frame = parsed as { action?: unknown; data?: unknown } | null;
  if (frame?.action !== "create" && frame?.action !== "update") return null;
  const result = validateEmscFeature(frame.data);
  return result.ok ? result.event : null;
}

/**
 * Parses GFZ GEOFON FDSN pipe-delimited text into NormalizedEarthquake records.
 * Format: `#EventID|Time|Latitude|Longitude|Depth/km|Author|Catalog|Contributor|ContributorID|MagType|Magnitude|MagAuthor|EventLocationName[|EventType]`
 * Safety rule: GFZ is a secondary agency and ALWAYS emits `tsunamiPotential: null` and `potentialText: null`.
 */
export function parseGfzText(text: string): ParsedFeed {
  const parsed: ParsedFeed = {
    events: [],
    skipped: 0,
    skipReasons: [],
    warnings: [],
  };
  if (typeof text !== "string" || text.trim() === "") return parsed;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === "" || line.startsWith("#")) continue;

    const cols = line.split("|");
    if (cols.length < 13) {
      parsed.skipped += 1;
      parsed.skipReasons.push("invalid_row");
      continue;
    }

    const eventType = cols[13]?.trim().toLowerCase();
    if (eventType && eventType !== "earthquake") {
      parsed.skipped += 1;
      parsed.skipReasons.push("non_earthquake");
      continue;
    }

    const eventTime = parseUtcTimestamp(cols[1]);
    if (!eventTime) {
      parsed.skipped += 1;
      parsed.skipReasons.push("invalid_datetime");
      continue;
    }

    const latitude = Number.parseFloat(cols[2] ?? "");
    const longitude = Number.parseFloat(cols[3] ?? "");
    if (
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      !inRange(latitude, -90, 90) ||
      !inRange(longitude, -180, 180)
    ) {
      parsed.skipped += 1;
      parsed.skipReasons.push("invalid_coordinates");
      continue;
    }
    if (!isWithinIndonesiaBbox(latitude, longitude)) {
      parsed.skipped += 1;
      parsed.skipReasons.push("outside_indonesia_bbox");
      continue;
    }

    const rawDepth = Number.parseFloat(cols[4] ?? "");
    const depthKm = Number.isFinite(rawDepth) ? Math.abs(rawDepth) : NaN;
    if (
      !Number.isFinite(depthKm) ||
      !inRange(depthKm, DEPTH_RANGE_KM.min, DEPTH_RANGE_KM.max)
    ) {
      parsed.skipped += 1;
      parsed.skipReasons.push("invalid_depth");
      continue;
    }

    const magnitude = Number.parseFloat(cols[10] ?? "");
    if (
      !Number.isFinite(magnitude) ||
      !inRange(magnitude, MAGNITUDE_RANGE.min, MAGNITUDE_RANGE.max)
    ) {
      parsed.skipped += 1;
      parsed.skipReasons.push("invalid_magnitude");
      continue;
    }

    const eventTimeUtc = eventTime.toISOString();
    const externalId = cols[0]?.trim() || null;
    const magType = cols[9]?.trim() || null;
    const regionName = cols[12]?.trim() ?? "";

    parsed.events.push({
      eventKey: eventKeyFor({ eventTimeUtc, latitude, longitude }),
      feed: "gfz",
      eventTimeUtc,
      eventTimeWib: formatWibDateTime(eventTime),
      latitude,
      longitude,
      depthKm,
      magnitude,
      regionName,
      potentialText: null,
      tsunamiPotential: null,
      feltText: null,
      feltReports: [],
      shakemapUrl: null,
      source: "GFZ",
      magType,
      externalId,
    });
  }
  return parsed;
}

export interface FetchSourceFeedOptions {
  /** Base URL override for BMKG TEWS feeds ("autogempa" | "gempaterkini" | "gempadirasakan"). */
  bmkgBaseUrl?: string;
  /** Explicit endpoint URL override (useful for tests or custom proxies). */
  url?: string;
  timeoutMs?: number;
  etag?: string | null;
  lastModified?: string | null;
  limit?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export type FetchSourceFeedResult =
  | {
      status: "ok";
      feed: FeedName;
      events: NormalizedEarthquake[];
      skipped: number;
      skipReasons: string[];
      warnings: string[];
      etag: string | null;
      lastModified: string | null;
    }
  | {
      status: "not-modified";
      feed: FeedName;
    };

async function fetchConditional(
  feed: FeedName,
  url: string,
  accept: string,
  options: FetchSourceFeedOptions,
): Promise<
  | { status: "not-modified" }
  | { status: "empty"; etag: string | null; lastModified: string | null }
  | { status: "ok"; response: Response }
> {
  const headers: Record<string, string> = {
    "user-agent": MULTI_SOURCE_USER_AGENT,
    accept,
  };
  if (options.etag) headers["if-none-match"] = options.etag;
  if (options.lastModified) headers["if-modified-since"] = options.lastModified;

  const response = await (options.fetchImpl ?? fetch)(url, {
    headers,
    signal: AbortSignal.timeout(options.timeoutMs ?? FETCH_TIMEOUT_MS),
  });
  if (response.status === 304) {
    await response.body?.cancel();
    return { status: "not-modified" };
  }
  if (response.status === 204) {
    await response.body?.cancel();
    return {
      status: "empty",
      etag: response.headers.get("etag"),
      lastModified: response.headers.get("last-modified"),
    };
  }
  if (!response.ok) {
    await response.body?.cancel();
    const now = options.now?.() ?? Date.now();
    throw new BmkgHttpError(
      feed,
      response.status,
      parseRetryAfter(response.headers.get("retry-after"), now),
      `${agencyOfFeed(feed)} ${feed}: HTTP ${response.status}`,
    );
  }
  return { status: "ok", response };
}

function emptyOk(
  feed: FeedName,
  etag: string | null,
  lastModified: string | null,
): FetchSourceFeedResult {
  return {
    status: "ok",
    feed,
    events: [],
    skipped: 0,
    skipReasons: [],
    warnings: [],
    etag,
    lastModified,
  };
}

export async function fetchInatewsFeed(
  options: FetchSourceFeedOptions = {},
): Promise<FetchSourceFeedResult> {
  const url = options.url ?? INATEWS_LIVE_URL;
  const fetched = await fetchConditional(
    "inatews",
    url,
    "application/xml, text/xml, */*",
    options,
  );
  if (fetched.status === "not-modified") {
    return { status: "not-modified", feed: "inatews" };
  }
  if (fetched.status === "empty") {
    return emptyOk("inatews", fetched.etag, fetched.lastModified);
  }
  const text = await fetched.response.text();
  const parsed = parseInatewsXml(text);
  return {
    status: "ok",
    feed: "inatews",
    ...parsed,
    etag: fetched.response.headers.get("etag"),
    lastModified: fetched.response.headers.get("last-modified"),
  };
}

export function buildUsgsQueryUrl(
  baseUrl = USGS_FDSN_URL,
  limit = DEFAULT_FDSN_LIMIT,
): string {
  const params = new URLSearchParams({
    format: "geojson",
    minlatitude: String(INDONESIA_BBOX.minLat),
    maxlatitude: String(INDONESIA_BBOX.maxLat),
    minlongitude: String(INDONESIA_BBOX.minLon),
    maxlongitude: String(INDONESIA_BBOX.maxLon),
    orderby: "time",
    limit: String(limit),
  });
  return `${baseUrl}?${params.toString()}`;
}

export async function fetchUsgsFeed(
  options: FetchSourceFeedOptions = {},
): Promise<FetchSourceFeedResult> {
  const url = options.url ?? buildUsgsQueryUrl(USGS_FDSN_URL, options.limit);
  const fetched = await fetchConditional(
    "usgs",
    url,
    "application/json",
    options,
  );
  if (fetched.status === "not-modified") {
    return { status: "not-modified", feed: "usgs" };
  }
  if (fetched.status === "empty") {
    return emptyOk("usgs", fetched.etag, fetched.lastModified);
  }
  const payload: unknown = await fetched.response.json();
  const parsed = parseUsgsGeoJson(payload);
  return {
    status: "ok",
    feed: "usgs",
    ...parsed,
    etag: fetched.response.headers.get("etag"),
    lastModified: fetched.response.headers.get("last-modified"),
  };
}

export function buildEmscQueryUrl(
  baseUrl = EMSC_FDSN_URL,
  limit = DEFAULT_FDSN_LIMIT,
): string {
  const params = new URLSearchParams({
    format: "json",
    minlat: String(INDONESIA_BBOX.minLat),
    maxlat: String(INDONESIA_BBOX.maxLat),
    minlon: String(INDONESIA_BBOX.minLon),
    maxlon: String(INDONESIA_BBOX.maxLon),
    limit: String(limit),
  });
  return `${baseUrl}?${params.toString()}`;
}

export async function fetchEmscFeed(
  options: FetchSourceFeedOptions = {},
): Promise<FetchSourceFeedResult> {
  const url = options.url ?? buildEmscQueryUrl(EMSC_FDSN_URL, options.limit);
  const fetched = await fetchConditional(
    "emsc",
    url,
    "application/json",
    options,
  );
  if (fetched.status === "not-modified") {
    return { status: "not-modified", feed: "emsc" };
  }
  if (fetched.status === "empty") {
    return emptyOk("emsc", fetched.etag, fetched.lastModified);
  }
  const payload: unknown = await fetched.response.json();
  const parsed = parseEmscGeoJson(payload);
  return {
    status: "ok",
    feed: "emsc",
    ...parsed,
    etag: fetched.response.headers.get("etag"),
    lastModified: fetched.response.headers.get("last-modified"),
  };
}

export function buildGfzQueryUrl(
  baseUrl = GFZ_FDSN_URL,
  limit = DEFAULT_FDSN_LIMIT,
): string {
  const params = new URLSearchParams({
    format: "text",
    minlat: String(INDONESIA_BBOX.minLat),
    maxlat: String(INDONESIA_BBOX.maxLat),
    minlon: String(INDONESIA_BBOX.minLon),
    maxlon: String(INDONESIA_BBOX.maxLon),
    limit: String(limit),
  });
  return `${baseUrl}?${params.toString()}`;
}

export async function fetchGfzFeed(
  options: FetchSourceFeedOptions = {},
): Promise<FetchSourceFeedResult> {
  const url = options.url ?? buildGfzQueryUrl(GFZ_FDSN_URL, options.limit);
  const fetched = await fetchConditional("gfz", url, "text/plain", options);
  if (fetched.status === "not-modified") {
    return { status: "not-modified", feed: "gfz" };
  }
  if (fetched.status === "empty") {
    return emptyOk("gfz", fetched.etag, fetched.lastModified);
  }
  const text = await fetched.response.text();
  const parsed = parseGfzText(text);
  return {
    status: "ok",
    feed: "gfz",
    ...parsed,
    etag: fetched.response.headers.get("etag"),
    lastModified: fetched.response.headers.get("last-modified"),
  };
}

function isBmkgTewsFeed(feed: FeedName): feed is BmkgFeedName {
  return (
    feed === "autogempa" ||
    feed === "gempaterkini" ||
    feed === "gempadirasakan"
  );
}

/** Unified dispatcher fetching & parsing any of the 7 Indoquake seismic feeds. */
export async function fetchSourceFeed(
  feed: FeedName,
  options: FetchSourceFeedOptions = {},
): Promise<FetchSourceFeedResult> {
  if (isBmkgTewsFeed(feed)) {
    const result = await fetchBmkgFeed(feed, {
      baseUrl: options.bmkgBaseUrl,
      timeoutMs: options.timeoutMs,
      etag: options.etag,
      lastModified: options.lastModified,
      fetchImpl: options.fetchImpl,
      now: options.now,
    });
    if (result.status === "not-modified") {
      return { status: "not-modified", feed };
    }
    const parsed = parseFeedPayload(result.payload, feed);
    return {
      status: "ok",
      feed,
      ...parsed,
      etag: result.etag,
      lastModified: result.lastModified,
    };
  }
  switch (feed) {
    case "inatews":
      return fetchInatewsFeed(options);
    case "usgs":
      return fetchUsgsFeed(options);
    case "emsc":
      return fetchEmscFeed(options);
    case "gfz":
      return fetchGfzFeed(options);
  }
}
