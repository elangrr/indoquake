import {
  buildHealth,
  buildStatus,
  countMultiSourceEarthquakes,
  earthquakeTotals,
  EVENT_KEY_PATTERN,
  getEarthquakeDetail as getDetail,
  listEarthquakes as listPage,
  listEarthquakesResponse as listPageResponse,
  pageMeta,
  type HealthSources,
  type ListQuery,
} from "@indoquake/api";
import {
  HEARTBEAT_KEY,
  type EarthquakeDetail,
  type EarthquakeEvent,
  type EarthquakeListResponse,
  type SourcesStatusResponse,
  type StatusPayload,
  type WorkerHeartbeat,
} from "@indoquake/shared";
import { getDb } from "./db";
import {
  buildLiveHealth,
  buildSourcesStatus,
  getLiveEarthquakeDetail,
  getLiveSnapshot,
  getLiveVolcanoes,
  isLiveFallbackEnabled,
  listLiveEarthquakes,
  peekLiveSnapshot,
} from "./live-aggregator";
import { getRedis } from "./redis";

/** Filters for listEarthquakes; page and q were added in R133 (options are only ever added). */
export type ListEarthquakesOptions = ListQuery;

/** Matching quakes, filtered (including province, source, multiSource, q) and paged in SQL, with live multi-source fallback. */
export async function listEarthquakes(options: ListEarthquakesOptions = {}): Promise<EarthquakeEvent[]> {
  const query: ListQuery = { ...options, limit: options.limit ?? 200 };
  try {
    const { data } = await listPage(getDb(), query);
    return data;
  } catch (error) {
    if (!isLiveFallbackEnabled()) throw error;
    const snapshot = await getLiveSnapshot();
    return listLiveEarthquakes(snapshot, query).data;
  }
}

export async function listEarthquakesWithMeta(
  query: ListQuery & { limit: number; page: number },
): Promise<EarthquakeListResponse> {
  try {
    return await listPageResponse(getDb(), query);
  } catch (error) {
    if (!isLiveFallbackEnabled()) throw error;
    const snapshot = await getLiveSnapshot();
    const { data, total } = listLiveEarthquakes(snapshot, query);
    return { data, meta: pageMeta(total, query.page, query.limit, data.length) };
  }
}

export async function getEarthquakeDetail(eventKey: string): Promise<EarthquakeDetail | null> {
  if (!EVENT_KEY_PATTERN.test(eventKey)) return null;
  try {
    return await getDetail(getDb(), eventKey);
  } catch (error) {
    if (!isLiveFallbackEnabled()) throw error;
    const snapshot = await getLiveSnapshot();
    return getLiveEarthquakeDetail(snapshot, eventKey);
  }
}

export function healthSources(): HealthSources {
  return {
    totals: () => earthquakeTotals(getDb()),
    heartbeat: async () => {
      const raw = await getRedis().get(HEARTBEAT_KEY);
      return raw ? (JSON.parse(raw) as WorkerHeartbeat) : null;
    },
  };
}

export async function getHealth() {
  const dbHealth = await buildHealth(healthSources());
  if (dbHealth.status === 200 || !isLiveFallbackEnabled()) {
    return dbHealth;
  }
  try {
    const snapshot = await getLiveSnapshot();
    return buildLiveHealth(snapshot);
  } catch {
    return dbHealth;
  }
}

export async function getStatus(): Promise<StatusPayload> {
  if (!isLiveFallbackEnabled()) {
    return buildStatus(healthSources());
  }
  const { body } = await getHealth();
  return {
    ...(body.data ?? { state: "unknown", lastSuccessAt: null, ageSeconds: null, latestEventAt: null }),
    at: body.time,
  };
}

export async function getSourcesStatus(): Promise<SourcesStatusResponse> {
  const volcanoPromise = getLiveVolcanoes().catch(() => null);

  let dbTotals: { count: number; latestEventAt: string | null } | null = null;
  let dbMultiSource = 0;
  try {
    const db = getDb();
    const [totals, multiSource] = await Promise.all([
      earthquakeTotals(db),
      countMultiSourceEarthquakes(db),
    ]);
    dbTotals = totals;
    dbMultiSource = multiSource;
  } catch {
    dbTotals = null;
  }

  let worker: WorkerHeartbeat | null = null;
  try {
    const raw = await getRedis().get(HEARTBEAT_KEY);
    worker = raw ? (JSON.parse(raw) as WorkerHeartbeat) : null;
  } catch {
    worker = null;
  }

  if (dbTotals !== null) {
    const liveVolcanoes = await volcanoPromise;
    return buildSourcesStatus({
      mode: "database",
      worker,
      liveSnapshot: peekLiveSnapshot(),
      liveVolcanoes,
      totalEvents: dbTotals.count,
      multiSourceEvents: dbMultiSource,
    });
  }

  const [liveSnapshot, liveVolcanoes] = await Promise.all([
    isLiveFallbackEnabled() ? getLiveSnapshot().catch(() => null) : Promise.resolve(null),
    volcanoPromise,
  ]);

  const events = liveSnapshot?.events ?? [];
  return buildSourcesStatus({
    mode: "live-fallback",
    worker,
    liveSnapshot,
    liveVolcanoes,
    totalEvents: events.length,
    multiSourceEvents: events.filter((event) => (event.sourceCount ?? 1) >= 2).length,
  });
}
