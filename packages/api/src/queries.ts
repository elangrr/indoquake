import { and, asc, count, desc, eq, gte, ilike, inArray, isNotNull, lte, max, or, sql, type SQL } from "drizzle-orm";
import {
  earthquakeFeeds,
  earthquakes,
  earthquakeUpdates,
  toEarthquakeEvent,
  type Database,
} from "@indoquake/database";
import {
  countByDay,
  countByHour,
  countByMonth,
  countByProvince,
  depthDistribution,
  magnitudeDistribution,
  summarize,
  type StatEvent,
} from "@indoquake/earthquake";
import { NEAR_SEA_MAX_KM, PROVINCE_OPTIONS } from "@indoquake/regions/meta";
import type {
  AgencyId,
  AreaKind,
  EarthquakeDetail,
  EarthquakeEvent,
  EarthquakeListResponse,
  FeedName,
} from "@indoquake/shared";
import { escapeLike, LIST_LIMIT_DEFAULT, pageMeta, type AreaFilters, type ListQuery } from "./params";

export const EVENT_KEY_PATTERN = /^[0-9a-f]{16}$/;

const FEEDS_BY_AGENCY: Record<AgencyId, readonly FeedName[]> = {
  BMKG: ["autogempa", "gempaterkini", "gempadirasakan"],
  InaTEWS: ["inatews"],
  USGS: ["usgs"],
  EMSC: ["emsc"],
  GFZ: ["gfz"],
};

function multiSourceSqlFilter(): SQL {
  return sql`(
    select count(distinct case
      when ${earthquakeFeeds.feed} in ('autogempa', 'gempaterkini', 'gempadirasakan') then 'BMKG'
      else lower(${earthquakeFeeds.feed})
    end)
    from ${earthquakeFeeds}
    where ${earthquakeFeeds.earthquakeId} = ${earthquakes.id}
  ) >= 2`;
}

function filtersFor(query: ListQuery): SQL | undefined {
  const filters: SQL[] = [];
  if (query.minMagnitude !== undefined) filters.push(gte(earthquakes.magnitude, query.minMagnitude));
  if (query.maxMagnitude !== undefined) filters.push(lte(earthquakes.magnitude, query.maxMagnitude));
  if (query.minDepthKm !== undefined) filters.push(gte(earthquakes.depthKm, query.minDepthKm));
  if (query.maxDepthKm !== undefined) filters.push(lte(earthquakes.depthKm, query.maxDepthKm));
  if (query.fromUtc) filters.push(gte(earthquakes.eventTimeUtc, new Date(query.fromUtc)));
  if (query.toUtc) filters.push(lte(earthquakes.eventTimeUtc, new Date(query.toUtc)));
  if (query.feltOnly) filters.push(isNotNull(earthquakes.feltText));
  if (query.tsunamiOnly) filters.push(eq(earthquakes.tsunamiPotential, true));
  if (query.source) {
    const agencyFeeds = [...FEEDS_BY_AGENCY[query.source]];
    filters.push(
      or(
        eq(earthquakes.source, query.source),
        sql`exists (
          select 1 from ${earthquakeFeeds}
          where ${earthquakeFeeds.earthquakeId} = ${earthquakes.id}
            and ${inArray(earthquakeFeeds.feed, agencyFeeds)}
        )`,
      )!,
    );
  }
  if (query.multiSource) filters.push(multiSourceSqlFilter());
  filters.push(...areaFiltersFor(query));
  if (query.q) filters.push(ilike(earthquakes.regionName, `%${escapeLike(query.q)}%`));
  return filters.length > 0 ? and(...filters) : undefined;
}

/** province= keeps its R133 meaning (stored province_slug, so legacy rows match); area and nearProvince need area_kind. */
function areaFiltersFor(query: AreaFilters): SQL[] {
  const filters: SQL[] = [];
  if (query.provinceSlug) filters.push(eq(earthquakes.provinceSlug, query.provinceSlug));
  if (query.area) filters.push(eq(earthquakes.areaKind, query.area));
  if (query.nearProvinceSlug) {
    filters.push(
      eq(earthquakes.areaKind, "sea"),
      eq(earthquakes.nearestProvinceSlug, query.nearProvinceSlug),
      lte(earthquakes.nearestProvinceKm, NEAR_SEA_MAX_KM),
    );
  }
  return filters;
}

/** One page of matching quakes, filtered and paged in SQL (no row cap, D10, D11), with batched multi-source feeds (zero N+1). */
export async function listEarthquakes(
  db: Database,
  query: ListQuery,
): Promise<{ data: EarthquakeEvent[]; total: number }> {
  const where = filtersFor(query);
  const limit = query.limit ?? LIST_LIMIT_DEFAULT;
  const page = query.page ?? 1;
  const direction = query.order === "asc" ? asc : desc;

  const [rows, [counted]] = await Promise.all([
    db
      .select()
      .from(earthquakes)
      .where(where)
      .orderBy(direction(earthquakes.eventTimeUtc), direction(earthquakes.id))
      .limit(limit)
      .offset((page - 1) * limit),
    db.select({ total: count() }).from(earthquakes).where(where),
  ]);

  const feedsByEqId = new Map<number, string[]>();
  if (rows.length > 0) {
    const ids = rows.map((row) => row.id);
    const feedRows = await db
      .select({ earthquakeId: earthquakeFeeds.earthquakeId, feed: earthquakeFeeds.feed })
      .from(earthquakeFeeds)
      .where(inArray(earthquakeFeeds.earthquakeId, ids))
      .orderBy(asc(earthquakeFeeds.firstSeenAt));
    for (const feedRow of feedRows) {
      const existing = feedsByEqId.get(feedRow.earthquakeId);
      if (existing) existing.push(feedRow.feed);
      else feedsByEqId.set(feedRow.earthquakeId, [feedRow.feed]);
    }
  }

  return {
    data: rows.map((row) => toEarthquakeEvent(row, feedsByEqId.get(row.id) ?? [])),
    total: counted?.total ?? 0,
  };
}

export async function listEarthquakesResponse(
  db: Database,
  query: ListQuery & { limit: number; page: number },
): Promise<EarthquakeListResponse> {
  const { data, total } = await listEarthquakes(db, query);
  return { data, meta: pageMeta(total, query.page, query.limit, data.length) };
}

/** Detail with feeds, agencies, sourceCount, and revisions (newest first); null for a malformed or unknown key. */
export async function getEarthquakeDetail(db: Database, eventKey: string): Promise<EarthquakeDetail | null> {
  if (!EVENT_KEY_PATTERN.test(eventKey)) return null;
  const [row] = await db.select().from(earthquakes).where(eq(earthquakes.eventKey, eventKey)).limit(1);
  if (!row) return null;
  const [feedRows, revisionRows] = await Promise.all([
    db
      .select({ feed: earthquakeFeeds.feed })
      .from(earthquakeFeeds)
      .where(eq(earthquakeFeeds.earthquakeId, row.id))
      .orderBy(asc(earthquakeFeeds.firstSeenAt)),
    db
      .select()
      .from(earthquakeUpdates)
      .where(eq(earthquakeUpdates.earthquakeId, row.id))
      .orderBy(desc(earthquakeUpdates.observedAt), desc(earthquakeUpdates.id)),
  ]);
  const feeds = feedRows.map((feedRow) => feedRow.feed);
  return {
    ...toEarthquakeEvent(row, feeds),
    feeds,
    revisions: revisionRows.map((revision) => ({
      field: revision.field,
      oldValue: revision.oldValue,
      newValue: revision.newValue,
      observedAt: revision.observedAt.toISOString(),
    })),
  };
}

export async function earthquakeTotals(db: Database): Promise<{ count: number; latestEventAt: string | null }> {
  const [row] = await db
    .select({ count: count(), latest: max(earthquakes.eventTimeUtc) })
    .from(earthquakes);
  const latest = row?.latest ?? null;
  return { count: row?.count ?? 0, latestEventAt: latest ? new Date(latest).toISOString() : null };
}

export async function countMultiSourceEarthquakes(db: Database): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(earthquakes)
    .where(multiSourceSqlFilter());
  return row?.total ?? 0;
}

export interface StatisticsQuery {
  period: string;
  fromUtc: string | null;
  provinceSlug?: string;
  area?: AreaKind;
  nowMs?: number;
}

/** Pure statistics assembly shared by SQL `getStatistics` and in-memory live fallback. */
export function computeStatisticsFromEvents(
  events: StatEvent[],
  monthEvents: Pick<StatEvent, "eventTimeUtc">[],
  query: StatisticsQuery,
) {
  const nowIso = new Date(query.nowMs ?? Date.now()).toISOString();
  return {
    data: {
      period: query.period,
      fromUtc: query.fromUtc,
      summary: summarize(events),
      magnitudeDistribution: magnitudeDistribution(events),
      depthDistribution: depthDistribution(events),
      byDay: countByDay(events, 30, nowIso),
      byHour: countByHour(events),
      byProvince: countByProvince(events, PROVINCE_OPTIONS, NEAR_SEA_MAX_KM),
      byMonth: countByMonth(monthEvents, 12, nowIso),
    },
    meta: { generatedAt: nowIso },
  };
}

/**
 * Statistics over every matching row (column-limited scan, no row cap, D11). byMonth covers the
 * last 12 WIB months whatever the period. byProvince lists all 38 provinces: count = land (and legacy rows
 * by their stored slug), seaCount = sea events within NEAR_SEA_MAX_KM of that province.
 */
export async function getStatistics(db: Database, query: StatisticsQuery) {
  const nowMs = query.nowMs ?? Date.now();
  const columns = {
    eventTimeUtc: earthquakes.eventTimeUtc,
    magnitude: earthquakes.magnitude,
    depthKm: earthquakes.depthKm,
    feltText: earthquakes.feltText,
    tsunamiPotential: earthquakes.tsunamiPotential,
    provinceSlug: earthquakes.provinceSlug,
    areaKind: earthquakes.areaKind,
    nearestProvinceSlug: earthquakes.nearestProvinceSlug,
    nearestProvinceKm: earthquakes.nearestProvinceKm,
  };
  const area = and(...areaFiltersFor({ provinceSlug: query.provinceSlug, area: query.area }));
  const yearAgo = new Date(nowMs - 400 * 86_400_000);
  const [rows, monthRows] = await Promise.all([
    db
      .select(columns)
      .from(earthquakes)
      .where(and(query.fromUtc ? gte(earthquakes.eventTimeUtc, new Date(query.fromUtc)) : undefined, area)),
    db
      .select({ eventTimeUtc: earthquakes.eventTimeUtc })
      .from(earthquakes)
      .where(and(gte(earthquakes.eventTimeUtc, yearAgo), area)),
  ]);
  const events = rows.map((row) => ({ ...row, eventTimeUtc: row.eventTimeUtc.toISOString() }));
  const monthEvents = monthRows.map((row) => ({ eventTimeUtc: row.eventTimeUtc.toISOString() }));
  return computeStatisticsFromEvents(events, monthEvents, { ...query, nowMs });
}

/**
 * In-memory equivalent of SQL `listEarthquakes`, used by live multi-source fallback when
 * Postgres is not configured or temporarily unreachable.
 */
export function filterEarthquakeEvents(
  events: readonly EarthquakeEvent[],
  query: ListQuery,
): { data: EarthquakeEvent[]; total: number } {
  const fromMs = query.fromUtc ? Date.parse(query.fromUtc) : null;
  const toMs = query.toUtc ? Date.parse(query.toUtc) : null;
  const needle = query.q ? query.q.toLowerCase() : null;

  const filtered = events.filter((event) => {
    if (query.minMagnitude !== undefined && event.magnitude < query.minMagnitude) return false;
    if (query.maxMagnitude !== undefined && event.magnitude > query.maxMagnitude) return false;
    if (query.minDepthKm !== undefined && event.depthKm < query.minDepthKm) return false;
    if (query.maxDepthKm !== undefined && event.depthKm > query.maxDepthKm) return false;
    if (fromMs !== null && Date.parse(event.eventTimeUtc) < fromMs) return false;
    if (toMs !== null && Date.parse(event.eventTimeUtc) > toMs) return false;
    if (query.feltOnly && !event.feltText) return false;
    if (query.tsunamiOnly && event.tsunamiPotential !== true) return false;
    if (query.provinceSlug && event.provinceSlug !== query.provinceSlug) return false;
    if (query.area && event.areaKind !== query.area) return false;
    if (query.nearProvinceSlug) {
      if (
        event.areaKind !== "sea" ||
        event.nearestProvinceSlug !== query.nearProvinceSlug ||
        event.nearestProvinceKm === null ||
        event.nearestProvinceKm === undefined ||
        event.nearestProvinceKm > NEAR_SEA_MAX_KM
      ) {
        return false;
      }
    }
    if (query.source) {
      const target = query.source;
      const matchesPrimary = event.source.toLowerCase() === target.toLowerCase();
      const matchesAgency = event.agencies?.includes(target) ?? false;
      if (!matchesPrimary && !matchesAgency) return false;
    }
    if (query.multiSource) {
      const countAgencies = event.sourceCount ?? event.agencies?.length ?? 1;
      if (countAgencies < 2) return false;
    }
    if (needle && !event.regionName.toLowerCase().includes(needle)) return false;
    return true;
  });

  const direction = query.order === "asc" ? 1 : -1;
  filtered.sort((a, b) => {
    const timeDiff = Date.parse(a.eventTimeUtc) - Date.parse(b.eventTimeUtc);
    if (timeDiff !== 0) return timeDiff * direction;
    return a.eventKey.localeCompare(b.eventKey) * direction;
  });

  const limit = query.limit ?? LIST_LIMIT_DEFAULT;
  const page = query.page ?? 1;
  const start = (page - 1) * limit;
  return { data: filtered.slice(start, start + limit), total: filtered.length };
}
