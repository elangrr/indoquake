import Redis from "ioredis";
import {
  HEARTBEAT_KEY,
  HEARTBEAT_TTL_SECONDS,
  SECONDARY_FEEDS,
  type FeedName,
  type WorkerHeartbeat,
} from "@indoquake/shared";
import { DOWN_AFTER_FAILURES, type FeedState } from "./scheduler";
import type { IngestTotals } from "./ingest";

const SECONDARY_FEED_SET = new Set<string>(SECONDARY_FEEDS);

export function createRedis(redisUrl: string): Redis {
  return new Redis(redisUrl, { maxRetriesPerRequest: 2, enableOfflineQueue: false });
}

function iso(ms: number | null): string | null {
  return ms === null ? null : new Date(ms).toISOString();
}

/**
 * Builds the Redis worker heartbeat across all active feeds with real per-feed event counts.
 * `lastSuccessAt` uses the freshest successful poll of `autogempa` and `inatews` (falling back
 * cleanly to `autogempa` when only BMKG TEWS feeds are configured).
 */
export function buildHeartbeat(
  states: FeedState[],
  totals: IngestTotals,
  startedAtMs: number,
  nowMs: number,
  eventCounts: Partial<Record<FeedName, number>> = {},
): WorkerHeartbeat {
  const feeds: WorkerHeartbeat["feeds"] = {};
  for (const state of states) {
    feeds[state.feed] = {
      fetched: state.consecutiveFailures === 0 && state.lastOkAt !== null,
      events: eventCounts[state.feed] ?? 0,
      ...(state.lastError && state.consecutiveFailures > 0 ? { error: state.lastError } : {}),
      lastOkAt: iso(state.lastOkAt),
      lastErrorAt: iso(state.lastErrorAt),
      consecutiveFailures: state.consecutiveFailures,
      intervalSeconds: state.intervalMs / 1000,
    };
  }
  const autogempaOk = states.find((state) => state.feed === "autogempa")?.lastOkAt ?? null;
  const inatewsOk = states.find((state) => state.feed === "inatews")?.lastOkAt ?? null;
  const freshestPrimaryOk =
    autogempaOk !== null && inatewsOk !== null
      ? Math.max(autogempaOk, inatewsOk)
      : (autogempaOk ?? inatewsOk);

  const primaryStates = states.filter((state) => !SECONDARY_FEED_SET.has(state.feed));
  const healthStates = primaryStates.length > 0 ? primaryStates : states;

  return {
    at: new Date(nowMs).toISOString(),
    ok: healthStates.every((state) => state.consecutiveFailures < DOWN_AFTER_FAILURES),
    lastSuccessAt: iso(freshestPrimaryOk),
    startedAt: new Date(startedAtMs).toISOString(),
    feeds,
    totals: { ...totals },
  };
}

export async function writeHeartbeat(redis: Redis, heartbeat: WorkerHeartbeat): Promise<void> {
  await redis.set(HEARTBEAT_KEY, JSON.stringify(heartbeat), "EX", HEARTBEAT_TTL_SECONDS);
}
