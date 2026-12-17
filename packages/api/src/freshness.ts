import {
  DOWN_AFTER_SECONDS,
  FRESH_MAX_AGE_SECONDS,
  type DataFreshness,
  type WorkerHeartbeat,
} from "@indoquake/shared";

function pickFreshestTimestamp(candidates: readonly (string | null | undefined)[]): string | null {
  let freshest: string | null = null;
  let freshestMs = -Infinity;
  for (const candidate of candidates) {
    if (typeof candidate !== "string" || candidate.trim() === "") continue;
    const ms = Date.parse(candidate);
    if (Number.isNaN(ms)) continue;
    if (ms > freshestMs) {
      freshestMs = ms;
      freshest = candidate;
    }
  }
  return freshest;
}

/**
 * Data freshness from the worker heartbeat (SPEC 4): uses the freshest timestamp among
 * `lastSuccessAt`, `feeds.autogempa.lastOkAt`, and `feeds.inatews.lastOkAt`.
 * fresh <= 90 s, stale <= 600 s, down beyond; no heartbeat is down when quakes are stored and
 * unknown on an empty database.
 */
export function computeFreshness(input: {
  heartbeat: WorkerHeartbeat | null;
  eventCount: number;
  latestEventAt: string | null;
  nowMs: number;
}): DataFreshness {
  const { heartbeat, eventCount, latestEventAt, nowMs } = input;
  const lastSuccessAt =
    pickFreshestTimestamp([
      heartbeat?.lastSuccessAt,
      heartbeat?.feeds?.autogempa?.lastOkAt,
      heartbeat?.feeds?.inatews?.lastOkAt,
    ]) ??
    (heartbeat?.feeds?.autogempa?.fetched || heartbeat?.feeds?.inatews?.fetched
      ? heartbeat.at
      : null) ??
    null;
  if (!heartbeat || !lastSuccessAt) {
    return { state: eventCount > 0 ? "down" : "unknown", lastSuccessAt, ageSeconds: null, latestEventAt };
  }
  const ageSeconds = Math.max(0, Math.round((nowMs - Date.parse(lastSuccessAt)) / 1000));
  const state = ageSeconds <= FRESH_MAX_AGE_SECONDS ? "fresh" : ageSeconds <= DOWN_AFTER_SECONDS ? "stale" : "down";
  return { state, lastSuccessAt, ageSeconds, latestEventAt };
}
