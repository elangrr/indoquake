import { and, eq, gte, lte, or, sql } from "drizzle-orm";
import {
  earthquakeFeeds,
  earthquakes,
  earthquakeUpdates,
  eventLog,
  toEarthquakeEvent,
  type Database,
  type EarthquakeRow,
} from "@indoquake/database";
import {
  agencyOfFeed,
  agencyPriority,
  CROSS_SOURCE_MAX_TIME_DELTA_MS,
  findCrossSourceDuplicate,
  type NormalizedEarthquake,
} from "@indoquake/bmkg";
import type { AgencyId, EarthquakeEvent, EarthquakeStreamPayload } from "@indoquake/shared";
import { areaColumnsAt } from "./area";
import { shouldAnnounce, shouldReannounce, type AnnounceDecision } from "./announce";
import {
  diffByAuthority,
  isTsunamiAuthority,
  type EarthquakeSnapshot,
  type FieldChange,
} from "./diff";

/** Transaction-scoped advisory lock: concurrent upserts (feeds, processes) run one at a time. */
export const INGEST_LOCK_KEY = 7133002;
/** Subscriptions default to M4.5; crossing it on a revision is worth a new notification. */
export const NOTIFY_THRESHOLD_MAGNITUDE = 4.5;

export type UpsertResult = "inserted" | "updated" | "unchanged";

export interface DedupMerge {
  storedKey: string;
  incomingKey: string;
  timeDeltaSeconds: number;
  distanceKm: number;
  magnitudeDelta: number;
}

export interface UpsertOutcome {
  result: UpsertResult;
  /** The full stored row after the write (hydrated with feeds, agencies, and sourceCount). */
  event: EarthquakeEvent;
  /** event_log id when a row was written (the SSE id), else null. */
  seq: number | null;
  payload: EarthquakeStreamPayload | null;
  announce: AnnounceDecision;
  /** Send notifications for this write (new young quake, or a significant revision). */
  notify: boolean;
  changes: FieldChange[];
  merge: DedupMerge | null;
}

function toSnapshot(row: EarthquakeRow): EarthquakeSnapshot {
  return {
    eventTimeUtc: row.eventTimeUtc.toISOString(),
    magnitude: row.magnitude,
    depthKm: row.depthKm,
    latitude: row.latitude,
    longitude: row.longitude,
    regionName: row.regionName,
    potentialText: row.potentialText,
    feltText: row.feltText,
    shakemapUrl: row.shakemapUrl,
    tsunamiPotential: row.tsunamiPotential,
  };
}

function fromEvent(event: NormalizedEarthquake): EarthquakeSnapshot {
  return {
    eventTimeUtc: event.eventTimeUtc,
    magnitude: event.magnitude,
    depthKm: event.depthKm,
    latitude: event.latitude,
    longitude: event.longitude,
    regionName: event.regionName,
    potentialText: event.potentialText,
    feltText: event.feltText,
    shakemapUrl: event.shakemapUrl,
    tsunamiPotential: event.tsunamiPotential,
  };
}

/** Derives deduplicated confirming agencies ordered from highest to lowest authority. */
export function deriveAgencies(feeds: readonly string[], primarySource: string): AgencyId[] {
  const seen = new Set<AgencyId>();
  const add = (token: string) => {
    if (token.trim() === "") return;
    seen.add(agencyOfFeed(token));
  };
  add(primarySource);
  for (const feed of feeds) add(feed);
  return [...seen].sort((a, b) => agencyPriority(b) - agencyPriority(a));
}

function hydrateEvent(row: EarthquakeRow, feeds: readonly string[]): EarthquakeEvent {
  const base = toEarthquakeEvent(row);
  const uniqueFeeds = [...new Set(feeds)];
  const agencies = deriveAgencies(uniqueFeeds, row.source);
  return {
    ...base,
    feeds: uniqueFeeds,
    agencies,
    sourceCount: agencies.length,
  };
}

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

async function listFeeds(tx: Tx, earthquakeId: number): Promise<string[]> {
  const rows = await tx
    .select({ feed: earthquakeFeeds.feed })
    .from(earthquakeFeeds)
    .where(eq(earthquakeFeeds.earthquakeId, earthquakeId));
  return rows.map((row) => row.feed);
}

async function touchFeed(tx: Tx, earthquakeId: number, feed: string): Promise<void> {
  await tx
    .insert(earthquakeFeeds)
    .values({ earthquakeId, feed })
    .onConflictDoUpdate({
      target: [earthquakeFeeds.earthquakeId, earthquakeFeeds.feed],
      set: { lastSeenAt: new Date() },
    });
}

async function appendLog(tx: Tx, payload: EarthquakeStreamPayload): Promise<number> {
  const [row] = await tx
    .insert(eventLog)
    .values({
      eventKey: payload.event.eventKey,
      type: payload.type === "earthquake:new" ? "new" : "updated",
      payload,
    })
    .returning({ id: eventLog.id });
  if (!row) throw new Error("event_log insert returned no id");
  return row.id;
}

/**
 * Stores one feed record in a single transaction:
 * - Matches against an existing quake (same eventKey, same-agency within 60 s / 50 km, or
 *   cross-agency within 90 s / 85 km & |dMag| <= 1.3 via `findCrossSourceDuplicate`).
 * - Applies authority-ranked merge (`BMKG > InaTEWS > GFZ > USGS > EMSC`):
 *   - Incoming >= existing authority: updates parameters, upgrades `source` if higher, logs revisions.
 *   - Incoming < existing authority: confirm-only (records feed in `earthquake_feeds`, never overwrites
 *     authoritative parameters, and emits a lightweight `earthquake:updated` with `notify: false`
 *     when a brand-new confirming feed arrives).
 * - Enforces tsunami authority safety: secondary sources (`usgs`, `emsc`, `gfz`) never set or overwrite
 *   `tsunamiPotential` or `potentialText`.
 */
export async function upsertEarthquake(
  db: Database,
  event: NormalizedEarthquake,
  options: { now?: number; notifyThreshold?: number } = {},
): Promise<UpsertOutcome> {
  const now = options.now ?? Date.now();
  const threshold = options.notifyThreshold ?? NOTIFY_THRESHOLD_MAGNITUDE;
  const allowTsunami = isTsunamiAuthority(event.source, event.feed);

  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${INGEST_LOCK_KEY})`);
    const time = Date.parse(event.eventTimeUtc);
    const candidates = await tx
      .select()
      .from(earthquakes)
      .where(
        or(
          eq(earthquakes.eventKey, event.eventKey),
          and(
            gte(earthquakes.eventTimeUtc, new Date(time - CROSS_SOURCE_MAX_TIME_DELTA_MS)),
            lte(earthquakes.eventTimeUtc, new Date(time + CROSS_SOURCE_MAX_TIME_DELTA_MS)),
          ),
        ),
      );
    const sameKey = candidates.find((row) => row.eventKey === event.eventKey);
    const match = sameKey ? null : findCrossSourceDuplicate(event, candidates);
    const existing = sameKey ?? match?.row ?? null;

    if (!existing) {
      const [inserted] = await tx
        .insert(earthquakes)
        .values({
          eventKey: event.eventKey,
          eventTimeUtc: new Date(event.eventTimeUtc),
          eventTimeWib: event.eventTimeWib,
          latitude: event.latitude,
          longitude: event.longitude,
          depthKm: event.depthKm,
          magnitude: event.magnitude,
          regionName: event.regionName,
          potentialText: allowTsunami ? event.potentialText : null,
          tsunamiPotential: allowTsunami ? event.tsunamiPotential : null,
          feltText: event.feltText,
          shakemapUrl: event.shakemapUrl,
          source: event.source,
          ...areaColumnsAt(event.latitude, event.longitude),
        })
        .onConflictDoNothing({ target: earthquakes.eventKey })
        .returning();
      if (!inserted) throw new Error(`event ${event.eventKey} appeared during insert`);
      await touchFeed(tx, inserted.id, event.feed);
      const stored = hydrateEvent(inserted, [event.feed]);
      const announce = shouldAnnounce(stored.eventTimeUtc, now);
      let seq: number | null = null;
      let payload: EarthquakeStreamPayload | null = null;
      if (announce !== "store") {
        const body: EarthquakeStreamPayload = { type: "earthquake:new", event: stored };
        seq = await appendLog(tx, body);
        payload = { ...body, seq };
      }
      return {
        result: "inserted",
        event: stored,
        seq,
        payload,
        announce,
        notify: announce === "notify",
        changes: [],
        merge: null,
      };
    }

    const existingFeeds = await listFeeds(tx, existing.id);
    const isNewFeed = !existingFeeds.includes(event.feed);
    await touchFeed(tx, existing.id, event.feed);
    const feeds = isNewFeed ? [...existingFeeds, event.feed] : existingFeeds;

    const merge: DedupMerge | null = match
      ? {
          storedKey: existing.eventKey,
          incomingKey: event.eventKey,
          timeDeltaSeconds: match.timeDeltaSeconds,
          distanceKm: Number(match.distanceKm.toFixed(3)),
          magnitudeDelta: Number((event.magnitude - existing.magnitude).toFixed(2)),
        }
      : null;

    const { changes, updates, confirmOnly, sourceUpgrade } = diffByAuthority(
      toSnapshot(existing),
      fromEvent(event),
      {
        existingSource: existing.source,
        incomingSource: event.source,
        incomingFeed: event.feed,
      },
    );

    if (confirmOnly) {
      const stored = hydrateEvent(existing, feeds);
      if (!isNewFeed) {
        return {
          result: "unchanged",
          event: stored,
          seq: null,
          payload: null,
          announce: "store",
          notify: false,
          changes: [],
          merge,
        };
      }
      const announce = shouldAnnounce(stored.eventTimeUtc, now);
      let seq: number | null = null;
      let payload: EarthquakeStreamPayload | null = null;
      if (announce !== "store") {
        const body: EarthquakeStreamPayload = {
          type: "earthquake:updated",
          event: stored,
          changedFields: ["feeds"],
        };
        seq = await appendLog(tx, body);
        payload = { ...body, seq };
      }
      return {
        result: "updated",
        event: stored,
        seq,
        payload,
        announce,
        notify: false,
        changes: [],
        merge,
      };
    }

    if (changes.length === 0 && !sourceUpgrade) {
      const stored = hydrateEvent(existing, feeds);
      return {
        result: "unchanged",
        event: stored,
        seq: null,
        payload: null,
        announce: "store",
        notify: false,
        changes,
        merge,
      };
    }

    const latitude = updates.latitude ?? existing.latitude;
    const longitude = updates.longitude ?? existing.longitude;
    const { eventTimeUtc, ...rest } = updates;
    const nowDate = new Date(now);
    const [updated] = await tx
      .update(earthquakes)
      .set({
        ...rest,
        ...(eventTimeUtc ? { eventTimeUtc: new Date(eventTimeUtc) } : {}),
        ...(sourceUpgrade ? { source: sourceUpgrade, eventTimeWib: event.eventTimeWib } : {}),
        ...areaColumnsAt(latitude, longitude),
        lastUpdatedAt: nowDate,
        updatedAt: nowDate,
      })
      .where(eq(earthquakes.id, existing.id))
      .returning();
    if (!updated) throw new Error(`event ${existing.eventKey} vanished during update`);
    if (changes.length > 0) {
      await tx.insert(earthquakeUpdates).values(
        changes.map((change) => ({
          earthquakeId: existing.id,
          field: change.field,
          oldValue: change.oldValue,
          newValue: change.newValue,
          observedAt: nowDate,
        })),
      );
    }
    const stored = hydrateEvent(updated, feeds);
    const announce = shouldAnnounce(stored.eventTimeUtc, now);
    let seq: number | null = null;
    let payload: EarthquakeStreamPayload | null = null;
    if (announce !== "store") {
      const body: EarthquakeStreamPayload = {
        type: "earthquake:updated",
        event: stored,
        changedFields: changes.map((change) => change.field),
      };
      seq = await appendLog(tx, body);
      payload = { ...body, seq };
    }
    const notify =
      announce === "notify" &&
      shouldReannounce(
        { magnitude: existing.magnitude, tsunamiPotential: existing.tsunamiPotential },
        { magnitude: updated.magnitude, tsunamiPotential: updated.tsunamiPotential },
        threshold,
      );
    return { result: "updated", event: stored, seq, payload, announce, notify, changes, merge };
  });
}
