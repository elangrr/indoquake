import { createHash } from "node:crypto";
import { haversineKm } from "@indoquake/geo";
import type { AgencyId } from "@indoquake/shared";

/** Two records are the same quake when origin times differ by at most this much ... */
export const DUPLICATE_MAX_TIME_DELTA_MS = 60_000;
/** ... and the epicentres are at most this far apart (BMKG revises origin parameters). */
export const DUPLICATE_MAX_DISTANCE_KM = 50;

/** Cross-agency origin solutions can differ slightly more due to velocity models & stations. */
export const CROSS_SOURCE_MAX_TIME_DELTA_MS = 90_000;
export const CROSS_SOURCE_MAX_DISTANCE_KM = 85;
export const CROSS_SOURCE_MAX_MAG_DELTA = 1.3;

/** Maps any feed name or agency label to its canonical AgencyId. */
export function agencyOfFeed(feed: string): AgencyId {
  switch (feed.trim().toLowerCase()) {
    case "autogempa":
    case "gempaterkini":
    case "gempadirasakan":
    case "bmkg":
      return "BMKG";
    case "inatews":
      return "InaTEWS";
    case "usgs":
      return "USGS";
    case "emsc":
    case "csem":
      return "EMSC";
    case "gfz":
    case "geofon":
      return "GFZ";
    default:
      return "BMKG";
  }
}

/**
 * Authority ranking for merging duplicate multi-agency detections.
 * Official BMKG TEWS (40) > BMKG InaTEWS (30) > GFZ (22) > USGS (20) > EMSC (15).
 */
export function agencyPriority(sourceOrFeed: string): number {
  switch (sourceOrFeed.trim().toLowerCase()) {
    case "autogempa":
    case "gempaterkini":
    case "gempadirasakan":
    case "bmkg":
      return 40;
    case "inatews":
      return 30;
    case "gfz":
    case "geofon":
      return 22;
    case "usgs":
      return 20;
    case "emsc":
    case "csem":
      return 15;
    default:
      return 10;
  }
}

/** Key of the first-seen fingerprint. A matched later revision keeps the stored key forever. */
export function eventKeyFor(input: {
  eventTimeUtc: string;
  latitude: number;
  longitude: number;
}): string {
  const time = new Date(input.eventTimeUtc).toISOString();
  const fingerprint = `${time}|${input.latitude.toFixed(2)}|${input.longitude.toFixed(2)}`;
  return createHash("sha1").update(fingerprint).digest("hex").slice(0, 16);
}

export interface DedupCandidate {
  eventTimeUtc: string | Date;
  latitude: number;
  longitude: number;
}

export interface DuplicateMatch<T> {
  row: T;
  timeDeltaSeconds: number;
  distanceKm: number;
}

/**
 * Returns the stored row describing the same quake as `candidate` (|dt| <= 60 s and <= 50 km),
 * the nearest one when several qualify, or null.
 */
export function findDuplicate<T extends DedupCandidate>(
  candidate: DedupCandidate,
  rows: readonly T[],
): DuplicateMatch<T> | null {
  const time = new Date(candidate.eventTimeUtc).getTime();
  let best: DuplicateMatch<T> | null = null;
  for (const row of rows) {
    const deltaMs = new Date(row.eventTimeUtc).getTime() - time;
    if (Math.abs(deltaMs) > DUPLICATE_MAX_TIME_DELTA_MS) continue;
    const distanceKm = haversineKm(candidate, row);
    if (distanceKm > DUPLICATE_MAX_DISTANCE_KM) continue;
    if (best === null || distanceKm < best.distanceKm) {
      best = { row, timeDeltaSeconds: deltaMs / 1000, distanceKm };
    }
  }
  return best;
}

export interface CrossSourceCandidate extends DedupCandidate {
  magnitude?: number | null;
  source?: string | null;
  feed?: string | null;
}

export interface CrossSourceDuplicateMatch<T> extends DuplicateMatch<T> {
  sameAgency: boolean;
  magnitudeDelta: number | null;
}

function resolveAgency(item: CrossSourceCandidate): AgencyId | null {
  if (item.source && item.source.trim() !== "") return agencyOfFeed(item.source);
  if (item.feed && item.feed.trim() !== "") return agencyOfFeed(item.feed);
  return null;
}

/**
 * Cross-agency deduplication matcher:
 * - Same agency (e.g. BMKG vs BMKG): |dt| <= 60 s and distance <= 50 km.
 * - Cross agency (e.g. BMKG vs USGS/EMSC/GFZ/InaTEWS): |dt| <= 90 s, distance <= 85 km,
 *   and |dMag| <= 1.3 when both events carry a finite magnitude.
 * Returns the closest matching row (tie-breaking on smaller |dt|), or null.
 */
export function findCrossSourceDuplicate<T extends CrossSourceCandidate>(
  candidate: CrossSourceCandidate,
  rows: readonly T[],
): CrossSourceDuplicateMatch<T> | null {
  const time = new Date(candidate.eventTimeUtc).getTime();
  if (Number.isNaN(time)) return null;
  const candidateAgency = resolveAgency(candidate);
  const candidateMag =
    typeof candidate.magnitude === "number" && Number.isFinite(candidate.magnitude)
      ? candidate.magnitude
      : null;

  let best: CrossSourceDuplicateMatch<T> | null = null;
  for (const row of rows) {
    const rowTime = new Date(row.eventTimeUtc).getTime();
    if (Number.isNaN(rowTime)) continue;
    const rowAgency = resolveAgency(row);
    const sameAgency =
      candidateAgency !== null && rowAgency !== null && candidateAgency === rowAgency;

    const maxTimeMs = sameAgency ? DUPLICATE_MAX_TIME_DELTA_MS : CROSS_SOURCE_MAX_TIME_DELTA_MS;
    const maxDistanceKm = sameAgency ? DUPLICATE_MAX_DISTANCE_KM : CROSS_SOURCE_MAX_DISTANCE_KM;

    const deltaMs = rowTime - time;
    if (Math.abs(deltaMs) > maxTimeMs) continue;

    const distanceKm = haversineKm(candidate, row);
    if (distanceKm > maxDistanceKm) continue;

    const rowMag =
      typeof row.magnitude === "number" && Number.isFinite(row.magnitude) ? row.magnitude : null;
    const magnitudeDelta =
      candidateMag !== null && rowMag !== null ? Math.abs(candidateMag - rowMag) : null;

    if (!sameAgency && magnitudeDelta !== null && magnitudeDelta > CROSS_SOURCE_MAX_MAG_DELTA) {
      continue;
    }

    if (
      best === null ||
      distanceKm < best.distanceKm ||
      (distanceKm === best.distanceKm && Math.abs(deltaMs / 1000) < Math.abs(best.timeDeltaSeconds))
    ) {
      best = {
        row,
        timeDeltaSeconds: deltaMs / 1000,
        distanceKm,
        sameAgency,
        magnitudeDelta,
      };
    }
  }
  return best;
}
