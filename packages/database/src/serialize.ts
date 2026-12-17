import { agencyOfFeed, agencyPriority, parseFeltReports } from "@indoquake/bmkg";
import { provinceBySlug, zoneOfEvent } from "@indoquake/regions/meta";
import type { AgencyId, AreaKind, EarthquakeEvent } from "@indoquake/shared";
import type { earthquakes } from "./schema";

export type EarthquakeRow = typeof earthquakes.$inferSelect;

const AREA_KINDS = new Set<string>(["land", "sea"]);

function deriveAgencies(source: string, feeds: readonly string[]): AgencyId[] {
  const seen = new Set<AgencyId>();
  for (const feed of feeds) {
    seen.add(agencyOfFeed(feed));
  }
  if (seen.size === 0) {
    seen.add(agencyOfFeed(source));
  }
  return [...seen].sort((a, b) => agencyPriority(b) - agencyPriority(a));
}

/**
 * Stored row to the contract shape (SSE payload, API JSON). Area comes from the stored columns:
 * land = province; sea = nearest province + km (province null); legacy (area_kind null) = stored province as before.
 * zone: the province's, else the nearest province's, else WIB.
 *
 * When `feeds` is supplied as a string array, populates `feeds`, deduped `agencies` (sorted by authority),
 * and `sourceCount`. Passing no 2nd argument (or calling via `rows.map(toEarthquakeEvent)`) keeps 1-arg
 * backwards compatibility.
 */
export function toEarthquakeEvent(row: EarthquakeRow, feeds?: readonly string[]): EarthquakeEvent {
  const areaKind = row.areaKind && AREA_KINDS.has(row.areaKind) ? (row.areaKind as AreaKind) : null;
  const provinceSlug = areaKind === "sea" ? null : (row.provinceSlug ?? null);
  const nearestProvinceSlug = areaKind === "sea" ? (row.nearestProvinceSlug ?? null) : null;
  const province = provinceSlug ? provinceBySlug(provinceSlug) : null;
  const nearest = nearestProvinceSlug ? provinceBySlug(nearestProvinceSlug) : null;

  const event: EarthquakeEvent = {
    eventKey: row.eventKey,
    eventTimeUtc: row.eventTimeUtc.toISOString(),
    eventTimeWib: row.eventTimeWib,
    latitude: row.latitude,
    longitude: row.longitude,
    depthKm: row.depthKm,
    magnitude: row.magnitude,
    regionName: row.regionName,
    potentialText: row.potentialText,
    tsunamiPotential: row.tsunamiPotential,
    feltText: row.feltText,
    feltReports: parseFeltReports(row.feltText ?? undefined),
    shakemapUrl: row.shakemapUrl,
    source: row.source,
    provinceSlug,
    provinceName: province?.name ?? null,
    areaKind,
    nearestProvinceSlug,
    nearestProvinceName: nearest?.name ?? null,
    nearestProvinceKm: areaKind === "sea" ? (row.nearestProvinceKm ?? null) : null,
    zone: zoneOfEvent({ provinceSlug, nearestProvinceSlug }),
    firstSeenAt: row.firstSeenAt.toISOString(),
    lastUpdatedAt: row.lastUpdatedAt.toISOString(),
  };

  // Guard against Array.prototype.map(toEarthquakeEvent) passing the numeric index as 2nd arg.
  if (Array.isArray(feeds)) {
    const uniqueFeeds = [
      ...new Set(feeds.filter((feed): feed is string => typeof feed === "string" && feed.trim() !== "")),
    ];
    const agencies = deriveAgencies(row.source, uniqueFeeds);
    event.feeds = uniqueFeeds;
    event.agencies = agencies;
    event.sourceCount = agencies.length;
  }

  return event;
}
