import type { Logger } from "pino";
import { BmkgHttpError, fetchSourceFeed, type NormalizedEarthquake } from "@indoquake/bmkg";
import type { Database } from "@indoquake/database";
import type { EarthquakeEvent, EarthquakeStreamPayload, FeedName } from "@indoquake/shared";
import type { PollOutcome } from "./scheduler";
import { upsertEarthquake } from "./store";

export interface IngestTotals {
  inserted: number;
  updated: number;
  unchanged: number;
}

export interface FeedPollerDeps {
  db: Database;
  logger: Logger;
  baseUrl: string;
  /** Best effort, called after commit; failures are logged, the event_log row stays the source of truth. */
  publish: (payload: EarthquakeStreamPayload) => Promise<void>;
  notify: (event: EarthquakeEvent) => Promise<void>;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export interface FeedPoller {
  poll: (feed: FeedName) => Promise<PollOutcome>;
  /** Stores, publishes, and notifies a single normalized event (used by pollers and EMSC WS push). */
  ingestEvent: (event: NormalizedEarthquake) => Promise<boolean>;
  totals: IngestTotals;
  /** Last observed event count per feed (preserved across 304 Not Modified responses). */
  lastEventCounts: Partial<Record<FeedName, number>>;
}

/**
 * Multi-agency feed poller: routes all 7 feeds (BMKG TEWS, InaTEWS, USGS, EMSC, GFZ) through
 * `fetchSourceFeed` with conditional GET validators, authority-ranked transactional upserts,
 * and post-commit publish/notify. A 304 is a successful poll with nothing to parse.
 */
export function createFeedPoller(deps: FeedPollerDeps): FeedPoller {
  const validators = new Map<FeedName, { etag: string | null; lastModified: string | null }>();
  const totals: IngestTotals = { inserted: 0, updated: 0, unchanged: 0 };
  const lastEventCounts: Partial<Record<FeedName, number>> = {};
  const now = deps.now ?? Date.now;
  const { logger } = deps;

  async function ingestEvent(event: NormalizedEarthquake): Promise<boolean> {
    const feed = event.feed;
    try {
      const outcome = await upsertEarthquake(deps.db, event, { now: now() });
      totals[outcome.result] += 1;
      // Log a dedup merge only when the merge changed the stored row (a re-parse of the same data is silent).
      if (outcome.merge && outcome.result !== "unchanged") {
        logger.info({ feed, source: event.source, ...outcome.merge }, "dedup merge");
      }
      if (outcome.result !== "unchanged") {
        logger.info(
          {
            feed,
            source: outcome.event.source,
            agencies: outcome.event.agencies,
            key: outcome.event.eventKey,
            result: outcome.result,
            announce: outcome.announce,
            seq: outcome.seq,
          },
          outcome.result === "inserted" ? "earthquake_new" : "earthquake_updated",
        );
      }
      if (outcome.payload) {
        await deps.publish(outcome.payload).catch((error: unknown) => {
          logger.warn({ feed, seq: outcome.seq, err: String(error) }, "publish_failed");
        });
      }
      if (outcome.notify) {
        await deps.notify(outcome.event).catch((error: unknown) => {
          logger.warn({ feed, key: outcome.event.eventKey, err: String(error) }, "notify_failed");
        });
      }
      return true;
    } catch (error) {
      logger.error({ feed, key: event.eventKey, err: String(error) }, "store_failed");
      return false;
    }
  }

  async function poll(feed: FeedName): Promise<PollOutcome> {
    let response;
    try {
      response = await fetchSourceFeed(feed, {
        bmkgBaseUrl: deps.baseUrl,
        etag: validators.get(feed)?.etag,
        lastModified: validators.get(feed)?.lastModified,
        fetchImpl: deps.fetchImpl,
        now,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.warn({ feed, err: message }, "source_fetch_failed");
      return {
        ok: false,
        error: message,
        retryAfterMs:
          error instanceof BmkgHttpError && error.retryAfterSeconds !== null
            ? error.retryAfterSeconds * 1000
            : null,
      };
    }
    if (response.status === "not-modified") return { ok: true };

    lastEventCounts[feed] = response.events.length;
    if (response.skipped > 0) {
      logger.warn({ feed, skipped: response.skipped, reasons: response.skipReasons }, "source_item_skipped");
    }
    for (const warning of response.warnings) logger.warn({ feed, warning }, "time_mismatch");

    let stored = true;
    for (const event of response.events) {
      const ok = await ingestEvent(event);
      if (!ok) stored = false;
    }
    // Keep the validators only when everything was stored, so a failed write is re-fetched in full.
    if (stored) validators.set(feed, { etag: response.etag, lastModified: response.lastModified });
    return { ok: true };
  }

  return { poll, ingestEvent, totals, lastEventCounts };
}
