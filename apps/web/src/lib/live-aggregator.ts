import {
  assignArea,
  computeStatisticsFromEvents,
  filterEarthquakeEvents,
  SingleFlightCache,
  type ListQuery,
  type StatisticsQuery,
} from "@indoquake/api";
import {
  agencyOfFeed,
  agencyPriority,
  fetchMagmaVolcanoes,
  fetchSourceFeed,
  findCrossSourceDuplicate,
  type FetchMagmaVolcanoesResult,
  type NormalizedEarthquake,
} from "@indoquake/bmkg";
import { provinceBySlug, zoneOfEvent } from "@indoquake/regions/meta";
import {
  ALL_FEEDS,
  BMKG_FEED_URLS,
  DOWN_AFTER_SECONDS,
  EMSC_FDSN_URL,
  FRESH_MAX_AGE_SECONDS,
  GFZ_FDSN_URL,
  INATEWS_LIVE_URL,
  MAGMA_VOLCANO_STATUS_URL,
  POLL_INTERVAL_SECONDS,
  USGS_FDSN_URL,
  type AgencyId,
  type DataFreshness,
  type EarthquakeDetail,
  type EarthquakeEvent,
  type FeedHeartbeat,
  type FeedName,
  type HealthResponse,
  type SourceHealthState,
  type SourcesStatusResponse,
  type SourceStatusItem,
  type StatusPayload,
  type VolcanoListResponse,
  type WorkerHeartbeat,
} from "@indoquake/shared";

const LIVE_QUAKES_TTL_MS = 15_000;
const LIVE_QUAKES_STALE_TTL_MS = 120_000;
const LIVE_VOLCANOES_TTL_MS = 5 * 60_000;
const LIVE_VOLCANOES_STALE_TTL_MS = 30 * 60_000;
const FEED_FETCH_TIMEOUT_MS = 6_500;
const VOLCANO_FETCH_TIMEOUT_MS = 7_500;
const MAX_FIRST_SEEN_KEYS = 2_000;

export interface LiveFeedTelemetry {
  feed: FeedName;
  agency: AgencyId;
  ok: boolean;
  latencyMs: number;
  events: number;
  lastOkAt: string | null;
  lastErrorAt: string | null;
  error: string | null;
}

export interface LiveSnapshot {
  fetchedAt: string;
  events: EarthquakeEvent[];
  feeds: Record<FeedName, LiveFeedTelemetry>;
  okFeedCount: number;
}

export interface LiveVolcanoSnapshot {
  result: FetchMagmaVolcanoesResult;
  latencyMs: number;
  lastOkAt: string | null;
  lastErrorAt: string | null;
}

interface AggregatorState {
  quakesCache: SingleFlightCache<string, LiveSnapshot>;
  volcanoesCache: SingleFlightCache<string, LiveVolcanoSnapshot>;
  lastOkByFeed: Partial<Record<FeedName, string>>;
  lastVolcanoOkAt: string | null;
  firstSeenAtByKey: Map<string, string>;
}

const globalForLive = globalThis as unknown as {
  indoquakeLiveState?: AggregatorState;
};

function getState(): AggregatorState {
  if (!globalForLive.indoquakeLiveState) {
    globalForLive.indoquakeLiveState = {
      quakesCache: new SingleFlightCache<string, LiveSnapshot>({
        ttlMs: LIVE_QUAKES_TTL_MS,
        staleTtlMs: LIVE_QUAKES_STALE_TTL_MS,
        staleIfError: true,
        maxEntries: 4,
      }),
      volcanoesCache: new SingleFlightCache<string, LiveVolcanoSnapshot>({
        ttlMs: LIVE_VOLCANOES_TTL_MS,
        staleTtlMs: LIVE_VOLCANOES_STALE_TTL_MS,
        staleIfError: true,
        maxEntries: 4,
      }),
      lastOkByFeed: {},
      lastVolcanoOkAt: null,
      firstSeenAtByKey: new Map(),
    };
  }
  return globalForLive.indoquakeLiveState;
}

export function clearLiveAggregatorCaches(): void {
  const state = getState();
  state.quakesCache.clear();
  state.volcanoesCache.clear();
  state.lastOkByFeed = {};
  state.lastVolcanoOkAt = null;
  state.firstSeenAtByKey.clear();
}

export function isDatabaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

export function isRedisConfigured(): boolean {
  return Boolean(process.env.REDIS_URL?.trim());
}

/**
 * Live direct fallback is enabled automatically outside unit tests unless explicitly disabled
 * via `INDOQUAKE_LIVE_FALLBACK=off`. Tests can opt in explicitly with `INDOQUAKE_LIVE_FALLBACK=on`.
 */
export function isLiveFallbackEnabled(): boolean {
  if (process.env.INDOQUAKE_LIVE_FALLBACK === "off") return false;
  if (process.env.INDOQUAKE_LIVE_FALLBACK === "on") return true;
  if (process.env.NODE_ENV === "test" || process.env.VITEST) return false;
  return true;
}

function feedOrderWeight(feed: FeedName): number {
  switch (feed) {
    case "autogempa":
      return 43;
    case "gempadirasakan":
      return 42;
    case "gempaterkini":
      return 41;
    case "inatews":
      return 30;
    case "gfz":
      return 22;
    case "usgs":
      return 20;
    case "emsc":
      return 15;
  }
}

interface FusedCluster {
  primary: NormalizedEarthquake;
  primaryPriority: number;
  feeds: FeedName[];
  agencies: Set<AgencyId>;
}

function rememberFirstSeen(key: string, nowIso: string, map: Map<string, string>): string {
  const existing = map.get(key);
  if (existing) return existing;
  map.set(key, nowIso);
  while (map.size > MAX_FIRST_SEEN_KEYS) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
  return nowIso;
}

function enrichToEvent(
  cluster: FusedCluster,
  nowIso: string,
  firstSeenMap: Map<string, string>,
): EarthquakeEvent {
  const p = cluster.primary;
  const isBmkgAuthority = agencyPriority(p.source) >= 30;
  const area = assignArea(p.latitude, p.longitude);
  const areaKind = area?.kind ?? null;
  const provinceSlug = area?.kind === "land" ? area.provinceSlug : null;
  const nearestProvinceSlug = area?.kind === "sea" ? area.nearestProvinceSlug : null;
  const nearestProvinceKm = area?.kind === "sea" ? area.nearestProvinceKm : null;
  const province = provinceSlug ? provinceBySlug(provinceSlug) : null;
  const nearest = nearestProvinceSlug ? provinceBySlug(nearestProvinceSlug) : null;
  const agencies = [...cluster.agencies].sort((a, b) => agencyPriority(b) - agencyPriority(a));
  const firstSeenAt = rememberFirstSeen(p.eventKey, nowIso, firstSeenMap);

  return {
    eventKey: p.eventKey,
    eventTimeUtc: p.eventTimeUtc,
    eventTimeWib: p.eventTimeWib,
    latitude: p.latitude,
    longitude: p.longitude,
    depthKm: p.depthKm,
    magnitude: p.magnitude,
    regionName: p.regionName,
    potentialText: isBmkgAuthority ? p.potentialText : null,
    tsunamiPotential: isBmkgAuthority ? p.tsunamiPotential : null,
    feltText: p.feltText,
    feltReports: p.feltReports,
    shakemapUrl: p.shakemapUrl,
    source: p.source,
    feeds: [...cluster.feeds],
    agencies,
    sourceCount: agencies.length,
    magType: p.magType ?? null,
    provinceSlug,
    provinceName: province?.name ?? null,
    areaKind,
    nearestProvinceSlug,
    nearestProvinceName: nearest?.name ?? null,
    nearestProvinceKm,
    zone: zoneOfEvent({ provinceSlug, nearestProvinceSlug }),
    firstSeenAt,
    lastUpdatedAt: nowIso,
  };
}

/**
 * Fuses multi-source normalized earthquakes using authority priority (BMKG > InaTEWS > GFZ > USGS > EMSC),
 * cross-agency deduplication, BMKG-only tsunami authority, and polygon area enrichment.
 */
export function fuseNormalizedEvents(
  incoming: readonly NormalizedEarthquake[],
  nowIso = new Date().toISOString(),
  firstSeenMap: Map<string, string> = new Map(),
): EarthquakeEvent[] {
  const sorted = [...incoming].sort(
    (a, b) =>
      feedOrderWeight(b.feed) - feedOrderWeight(a.feed) ||
      Date.parse(b.eventTimeUtc) - Date.parse(a.eventTimeUtc),
  );

  const clusters: FusedCluster[] = [];

  for (const candidate of sorted) {
    const match = findCrossSourceDuplicate(
      candidate,
      clusters.map((cluster) => ({
        cluster,
        eventTimeUtc: cluster.primary.eventTimeUtc,
        latitude: cluster.primary.latitude,
        longitude: cluster.primary.longitude,
        magnitude: cluster.primary.magnitude,
        source: cluster.primary.source,
        feed: cluster.primary.feed,
      })),
    );

    if (!match) {
      clusters.push({
        primary: { ...candidate },
        primaryPriority: agencyPriority(candidate.feed),
        feeds: [candidate.feed],
        agencies: new Set([agencyOfFeed(candidate.feed)]),
      });
      continue;
    }

    const target = match.row.cluster;
    if (!target.feeds.includes(candidate.feed)) {
      target.feeds.push(candidate.feed);
    }
    target.agencies.add(agencyOfFeed(candidate.feed));

    const candidatePriority = agencyPriority(candidate.feed);
    // Same official BMKG TEWS tier: enrich missing official BMKG details (feltText, shakemap, tsunami).
    if (target.primaryPriority === 40 && candidatePriority === 40) {
      target.primary = {
        ...target.primary,
        potentialText: target.primary.potentialText ?? candidate.potentialText,
        tsunamiPotential: target.primary.tsunamiPotential ?? candidate.tsunamiPotential,
        feltText: target.primary.feltText ?? candidate.feltText,
        feltReports:
          target.primary.feltReports.length > 0 ? target.primary.feltReports : candidate.feltReports,
        shakemapUrl: target.primary.shakemapUrl ?? candidate.shakemapUrl,
      };
    } else if (!target.primary.magType && candidate.magType) {
      // Lower-priority confirming agency never overwrites primary origin/magnitude/tsunami fields.
      target.primary = { ...target.primary, magType: candidate.magType };
    }
  }

  const events = clusters.map((cluster) => enrichToEvent(cluster, nowIso, firstSeenMap));
  events.sort(
    (a, b) =>
      Date.parse(b.eventTimeUtc) - Date.parse(a.eventTimeUtc) ||
      b.eventKey.localeCompare(a.eventKey),
  );
  return events;
}

export interface FetchLiveSnapshotOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  now?: () => number;
}

export async function fetchLiveSnapshotDirect(
  options: FetchLiveSnapshotOptions = {},
): Promise<LiveSnapshot> {
  const state = getState();
  const nowFn = options.now ?? Date.now;
  const timeoutMs = options.timeoutMs ?? FEED_FETCH_TIMEOUT_MS;

  const feedResults = await Promise.all(
    ALL_FEEDS.map(async (feed) => {
      const startedAt = nowFn();
      try {
        const res = await fetchSourceFeed(feed, {
          timeoutMs,
          fetchImpl: options.fetchImpl,
          now: nowFn,
        });
        const latencyMs = Math.max(0, Math.round(nowFn() - startedAt));
        const okAt = new Date(nowFn()).toISOString();
        const events = res.status === "ok" ? res.events : [];
        state.lastOkByFeed[feed] = okAt;
        const telemetry: LiveFeedTelemetry = {
          feed,
          agency: agencyOfFeed(feed),
          ok: true,
          latencyMs,
          events: events.length,
          lastOkAt: okAt,
          lastErrorAt: null,
          error: null,
        };
        return { telemetry, events };
      } catch (error) {
        const latencyMs = Math.max(0, Math.round(nowFn() - startedAt));
        const errAt = new Date(nowFn()).toISOString();
        const telemetry: LiveFeedTelemetry = {
          feed,
          agency: agencyOfFeed(feed),
          ok: false,
          latencyMs,
          events: 0,
          lastOkAt: state.lastOkByFeed[feed] ?? null,
          lastErrorAt: errAt,
          error: error instanceof Error ? error.message : "Gagal mengambil feed",
        };
        return { telemetry, events: [] as NormalizedEarthquake[] };
      }
    }),
  );

  const fetchedAt = new Date(nowFn()).toISOString();
  const feeds = {} as Record<FeedName, LiveFeedTelemetry>;
  const allNormalized: NormalizedEarthquake[] = [];
  let okFeedCount = 0;

  for (const item of feedResults) {
    feeds[item.telemetry.feed] = item.telemetry;
    if (item.telemetry.ok) okFeedCount += 1;
    allNormalized.push(...item.events);
  }

  if (okFeedCount === 0) {
    throw new Error("Semua sumber seismik tidak dapat dijangkau");
  }

  const events = fuseNormalizedEvents(allNormalized, fetchedAt, state.firstSeenAtByKey);
  return { fetchedAt, events, feeds, okFeedCount };
}

/** Single-flight cached (15s fresh, 120s SWR) multi-source live seismic snapshot. */
export async function getLiveSnapshot(
  options?: FetchLiveSnapshotOptions,
): Promise<LiveSnapshot> {
  if (options?.fetchImpl) {
    return fetchLiveSnapshotDirect(options);
  }
  return getState().quakesCache.getOrLoad("snapshot", () => fetchLiveSnapshotDirect(options));
}

export function peekLiveSnapshot(): LiveSnapshot | null {
  return getState().quakesCache.peek("snapshot")?.value ?? null;
}

export async function getLiveVolcanoes(options?: {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  now?: () => number;
}): Promise<LiveVolcanoSnapshot> {
  const loader = async (): Promise<LiveVolcanoSnapshot> => {
    const state = getState();
    const nowFn = options?.now ?? Date.now;
    const startedAt = nowFn();
    const result = await fetchMagmaVolcanoes({
      timeoutMs: options?.timeoutMs ?? VOLCANO_FETCH_TIMEOUT_MS,
      fetchImpl: options?.fetchImpl,
      now: nowFn,
    });
    const latencyMs = Math.max(0, Math.round(nowFn() - startedAt));
    if (result.live) {
      state.lastVolcanoOkAt = result.updatedAt;
    }
    return {
      result,
      latencyMs,
      lastOkAt: result.live ? result.updatedAt : state.lastVolcanoOkAt,
      lastErrorAt: result.live ? null : result.updatedAt,
    };
  };

  if (options?.fetchImpl) return loader();
  return getState().volcanoesCache.getOrLoad("volcanoes", loader);
}

export function listLiveEarthquakes(
  snapshot: LiveSnapshot,
  query: ListQuery,
): { data: EarthquakeEvent[]; total: number } {
  return filterEarthquakeEvents(snapshot.events, query);
}

export function getLiveEarthquakeDetail(
  snapshot: LiveSnapshot,
  eventKey: string,
): EarthquakeDetail | null {
  const found = snapshot.events.find((event) => event.eventKey === eventKey);
  if (!found) return null;
  return {
    ...found,
    feeds: found.feeds ?? [],
    revisions: [],
  };
}

export function getLiveStatistics(snapshot: LiveSnapshot, query: StatisticsQuery) {
  const nowMs = query.nowMs ?? Date.now();
  const fromMs = query.fromUtc ? Date.parse(query.fromUtc) : null;
  const yearAgoMs = nowMs - 400 * 86_400_000;

  const matchesArea = (event: EarthquakeEvent) => {
    if (query.provinceSlug && event.provinceSlug !== query.provinceSlug) return false;
    if (query.area && event.areaKind !== query.area) return false;
    return true;
  };

  const areaEvents = snapshot.events.filter(matchesArea);
  const periodEvents =
    fromMs === null
      ? areaEvents
      : areaEvents.filter((event) => Date.parse(event.eventTimeUtc) >= fromMs);
  const monthEvents = areaEvents.filter((event) => Date.parse(event.eventTimeUtc) >= yearAgoMs);

  return computeStatisticsFromEvents(periodEvents, monthEvents, { ...query, nowMs });
}

function syntheticHeartbeat(snapshot: LiveSnapshot): WorkerHeartbeat {
  const feeds: Partial<Record<FeedName, FeedHeartbeat>> = {};
  for (const feed of ALL_FEEDS) {
    const item = snapshot.feeds[feed];
    feeds[feed] = {
      fetched: item.ok,
      events: item.events,
      lastOkAt: item.lastOkAt,
      lastErrorAt: item.lastErrorAt,
      consecutiveFailures: item.ok ? 0 : 1,
      intervalSeconds: POLL_INTERVAL_SECONDS[feed],
      ...(item.error ? { error: item.error } : {}),
    };
  }
  const primaryOkTimes = [
    snapshot.feeds.autogempa.lastOkAt,
    snapshot.feeds.inatews.lastOkAt,
    snapshot.fetchedAt,
  ].filter((t): t is string => typeof t === "string" && !Number.isNaN(Date.parse(t)));
  primaryOkTimes.sort((a, b) => Date.parse(b) - Date.parse(a));
  return {
    at: snapshot.fetchedAt,
    ok: snapshot.okFeedCount > 0,
    lastSuccessAt: primaryOkTimes[0] ?? snapshot.fetchedAt,
    feeds,
  };
}

export function buildLiveHealth(
  snapshot: LiveSnapshot,
  nowMs = Date.now(),
): { status: 200 | 503; body: HealthResponse } {
  const worker = syntheticHeartbeat(snapshot);
  const latestEventAt = snapshot.events[0]?.eventTimeUtc ?? null;
  const lastSuccessAt = worker.lastSuccessAt ?? snapshot.fetchedAt;
  const ageSeconds = Math.max(0, Math.round((nowMs - Date.parse(lastSuccessAt)) / 1000));
  const state: DataFreshness["state"] =
    ageSeconds <= FRESH_MAX_AGE_SECONDS
      ? "fresh"
      : ageSeconds <= DOWN_AFTER_SECONDS
        ? "stale"
        : "down";
  const ok = snapshot.okFeedCount > 0;

  return {
    status: ok ? 200 : 503,
    body: {
      status: ok ? "ok" : "degraded",
      time: new Date(nowMs).toISOString(),
      checks: {
        database: { ok: false, latencyMs: null, error: "Mode langsung (tanpa database)" },
        redis: { ok: false, error: "Mode langsung (tanpa Redis)" },
      },
      earthquakes: { count: snapshot.events.length, latestEventAt },
      worker,
      data: {
        state,
        lastSuccessAt,
        ageSeconds,
        latestEventAt,
      },
    },
  };
}

export function buildLiveStatus(snapshot: LiveSnapshot, nowMs = Date.now()): StatusPayload {
  const { body } = buildLiveHealth(snapshot, nowMs);
  return {
    ...(body.data ?? {
      state: "unknown",
      lastSuccessAt: null,
      ageSeconds: null,
      latestEventAt: null,
    }),
    at: body.time,
  };
}

export function filterVolcanoResponse(
  volcanoSnapshot: LiveVolcanoSnapshot,
  filters: { level?: number; minLevel?: number; q?: string },
): VolcanoListResponse {
  const { result } = volcanoSnapshot;
  const needle = filters.q?.trim().toLowerCase() ?? "";
  const data = result.volcanoes.filter((v) => {
    if (filters.level !== undefined && v.level !== filters.level) return false;
    if (filters.minLevel !== undefined && v.level < filters.minLevel) return false;
    if (needle !== "") {
      const haystack = `${v.name} ${v.province} ${v.region}`.toLowerCase();
      if (!haystack.includes(needle)) return false;
    }
    return true;
  });

  return {
    data,
    meta: {
      total: data.length,
      live: result.live,
      updatedAt: result.updatedAt,
      counts: result.counts,
      source: result.source,
    },
  };
}

function healthStateFromHeartbeat(
  hb: FeedHeartbeat | undefined,
  intervalSeconds: number,
  nowMs: number,
): SourceHealthState {
  if (!hb) return "unknown";
  const fails = hb.consecutiveFailures ?? 0;
  if (fails >= 3) return "down";
  if (hb.lastOkAt) {
    const ageSec = (nowMs - Date.parse(hb.lastOkAt)) / 1000;
    if (fails > 0 || (Number.isFinite(ageSec) && ageSec > Math.max(180, intervalSeconds * 4))) {
      return "degraded";
    }
    return "ok";
  }
  if (hb.fetched) return "ok";
  if (hb.error) return "down";
  return "unknown";
}

function maxTimestamp(values: readonly (string | null | undefined)[]): string | null {
  let best: string | null = null;
  let bestMs = -Infinity;
  for (const value of values) {
    if (!value) continue;
    const ms = Date.parse(value);
    if (!Number.isNaN(ms) && ms > bestMs) {
      bestMs = ms;
      best = value;
    }
  }
  return best;
}

function buildGroupSourceStatus(args: {
  id: string;
  agency: AgencyId;
  name: string;
  role: "primary" | "secondary";
  tsunamiAuthority: boolean;
  feeds: FeedName[];
  intervalSeconds: number;
  url: string;
  description: string;
  worker: WorkerHeartbeat | null;
  liveSnapshot: LiveSnapshot | null;
  nowMs: number;
}): SourceStatusItem {
  const {
    id,
    agency,
    name,
    role,
    tsunamiAuthority,
    feeds,
    intervalSeconds,
    url,
    description,
    worker,
    liveSnapshot,
    nowMs,
  } = args;

  const liveItems = liveSnapshot ? feeds.map((f) => liveSnapshot.feeds[f]).filter(Boolean) : [];
  const workerItems = worker ? feeds.map((f) => worker.feeds[f]).filter((x): x is FeedHeartbeat => Boolean(x)) : [];

  let status: SourceHealthState = "unknown";
  let latencyMs: number | null = null;
  let events = 0;
  let lastOkAt: string | null = null;
  let lastErrorAt: string | null = null;
  let error: string | null = null;

  if (liveItems.length > 0 && workerItems.length === 0) {
    const okCount = liveItems.filter((item) => item.ok).length;
    status = okCount === liveItems.length ? "ok" : okCount > 0 ? "degraded" : "down";
    latencyMs = Math.round(liveItems.reduce((sum, item) => sum + item.latencyMs, 0) / liveItems.length);
    events = liveItems.reduce((sum, item) => sum + item.events, 0);
    lastOkAt = maxTimestamp(liveItems.map((item) => item.lastOkAt));
    lastErrorAt = maxTimestamp(liveItems.map((item) => item.lastErrorAt));
    error = liveItems.find((item) => item.error)?.error ?? null;
  } else if (workerItems.length > 0) {
    const states = workerItems.map((hb) => healthStateFromHeartbeat(hb, intervalSeconds, nowMs));
    const okCount = states.filter((s) => s === "ok").length;
    const downCount = states.filter((s) => s === "down").length;
    status = okCount === states.length ? "ok" : downCount === states.length ? "down" : "degraded";
    events = workerItems.reduce((sum, hb) => sum + (hb.events ?? 0), 0);
    lastOkAt = maxTimestamp(workerItems.map((hb) => hb.lastOkAt ?? (hb.fetched ? worker?.at : null)));
    lastErrorAt = maxTimestamp(workerItems.map((hb) => hb.lastErrorAt));
    error = workerItems.find((hb) => hb.error)?.error ?? null;
    if (liveItems.length > 0) {
      latencyMs = Math.round(liveItems.reduce((sum, item) => sum + item.latencyMs, 0) / liveItems.length);
    }
  }

  return {
    id,
    agency,
    name,
    role,
    tsunamiAuthority,
    status,
    latencyMs,
    events,
    lastOkAt,
    lastErrorAt,
    error,
    feeds,
    intervalSeconds,
    url,
    description,
  };
}

export function buildSourcesStatus(input: {
  mode: "database" | "live-fallback";
  worker: WorkerHeartbeat | null;
  liveSnapshot: LiveSnapshot | null;
  liveVolcanoes: LiveVolcanoSnapshot | null;
  totalEvents: number;
  multiSourceEvents: number;
  nowMs?: number;
}): SourcesStatusResponse {
  const nowMs = input.nowMs ?? Date.now();
  const { mode, worker, liveSnapshot, liveVolcanoes, totalEvents, multiSourceEvents } = input;

  const sources: SourceStatusItem[] = [
    buildGroupSourceStatus({
      id: "bmkg-tews",
      agency: "BMKG",
      name: "BMKG TEWS",
      role: "primary",
      tsunamiAuthority: true,
      feeds: ["autogempa", "gempaterkini", "gempadirasakan"],
      intervalSeconds: POLL_INTERVAL_SECONDS.autogempa,
      url: BMKG_FEED_URLS.autogempa,
      description:
        "Otoritas resmi gempa bumi dan peringatan dini tsunami Indonesia (autogempa, M5+, dirasakan).",
      worker,
      liveSnapshot,
      nowMs,
    }),
    buildGroupSourceStatus({
      id: "bmkg-inatews",
      agency: "InaTEWS",
      name: "BMKG InaTEWS Live",
      role: "primary",
      tsunamiAuthority: true,
      feeds: ["inatews"],
      intervalSeconds: POLL_INTERVAL_SECONDS.inatews,
      url: INATEWS_LIVE_URL,
      description: "Feed real-time BMKG InaTEWS mencakup gempa M2,0+ dalam hitungan detik.",
      worker,
      liveSnapshot,
      nowMs,
    }),
    buildGroupSourceStatus({
      id: "usgs",
      agency: "USGS",
      name: "USGS ComCat",
      role: "secondary",
      tsunamiAuthority: false,
      feeds: ["usgs"],
      intervalSeconds: POLL_INTERVAL_SECONDS.usgs,
      url: USGS_FDSN_URL,
      description:
        "Katalog seismik global United States Geological Survey untuk verifikasi silang lintas lembaga.",
      worker,
      liveSnapshot,
      nowMs,
    }),
    buildGroupSourceStatus({
      id: "gfz",
      agency: "GFZ",
      name: "GFZ GEOFON",
      role: "secondary",
      tsunamiAuthority: false,
      feeds: ["gfz"],
      intervalSeconds: POLL_INTERVAL_SECONDS.gfz,
      url: GFZ_FDSN_URL,
      description:
        "Jaringan seismik global GFZ Potsdam (GEOFON) dengan cakupan cepat wilayah Samudra Hindia & Pasifik.",
      worker,
      liveSnapshot,
      nowMs,
    }),
    buildGroupSourceStatus({
      id: "emsc",
      agency: "EMSC",
      name: "EMSC / CSEM",
      role: "secondary",
      tsunamiAuthority: false,
      feeds: ["emsc"],
      intervalSeconds: POLL_INTERVAL_SECONDS.emsc,
      url: EMSC_FDSN_URL,
      description:
        "European-Mediterranean Seismological Centre (FDSN & WebSocket push) untuk konfirmasi independen.",
      worker,
      liveSnapshot,
      nowMs,
    }),
    {
      id: "pvmbg-magma",
      agency: "PVMBG",
      name: "PVMBG / MAGMA Indonesia",
      role: "volcano",
      tsunamiAuthority: false,
      status: liveVolcanoes
        ? liveVolcanoes.result.live
          ? "ok"
          : "degraded"
        : "unknown",
      latencyMs: liveVolcanoes?.latencyMs ?? null,
      events: liveVolcanoes?.result.volcanoes.length ?? 0,
      lastOkAt: liveVolcanoes?.lastOkAt ?? null,
      lastErrorAt: liveVolcanoes?.lastErrorAt ?? null,
      error: liveVolcanoes?.result.error ?? null,
      intervalSeconds: 300,
      url: MAGMA_VOLCANO_STATUS_URL,
      description:
        "Status tingkat aktivitas gunung api resmi Indonesia (Level I–IV) dari Kementerian ESDM.",
    },
  ];

  return {
    updatedAt: new Date(nowMs).toISOString(),
    mode,
    sources,
    summary: {
      totalSources: sources.length,
      healthySources: sources.filter((source) => source.status === "ok").length,
      totalEvents,
      multiSourceEvents,
    },
  };
}
