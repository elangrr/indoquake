import type { BmkgTeWsFeedName, FeedName } from "@indoquake/shared";
import { ALL_FEEDS, POLL_INTERVAL_SECONDS } from "@indoquake/shared";
import { DEFAULT_BMKG_BASE_URL } from "@indoquake/bmkg";

export const MIN_POLL_SECONDS = 5;
export const DEFAULT_EVENT_LOG_RETENTION_HOURS = 72;

const BMKG_TEWS_FEEDS: readonly BmkgTeWsFeedName[] = [
  "autogempa",
  "gempaterkini",
  "gempadirasakan",
];

export interface WorkerConfig {
  databaseUrl: string;
  redisUrl: string;
  bmkgBaseUrl: string;
  /** Enable BMKG InaTEWS + USGS + EMSC + GFZ multi-source ingestion (default true). */
  multiSourceEnabled: boolean;
  /** Enable real-time EMSC SeismicPortal WebSocket listener (default true when multiSourceEnabled). */
  emscWsEnabled: boolean;
  pollIntervalsSeconds: Record<FeedName, number>;
  logLevel: string;
  /** 0 = keep every quake forever (default). */
  retentionDays: number;
  eventLogRetentionHours: number;
  /** false only for REGION_BACKFILL=off (stop switch, D24). */
  regionBackfill: boolean;
}

type Env = Record<string, string | undefined>;

function number(value: string | undefined): number | null {
  if (value === undefined || value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function boolFlag(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.trim() === "") return fallback;
  const normalized = value.trim().toLowerCase();
  if (normalized === "false" || normalized === "0" || normalized === "off" || normalized === "no") {
    return false;
  }
  if (normalized === "true" || normalized === "1" || normalized === "on" || normalized === "yes") {
    return true;
  }
  return fallback;
}

function bmkgPollSeconds(env: Env, name: string, fallback: number): number {
  const legacy = number(env.BMKG_POLL_INTERVAL_SECONDS);
  const value = legacy ?? number(env[name]) ?? fallback;
  return Math.max(MIN_POLL_SECONDS, value);
}

function sourcePollSeconds(env: Env, names: readonly string[], fallback: number): number {
  for (const name of names) {
    const parsed = number(env[name]);
    if (parsed !== null) return Math.max(MIN_POLL_SECONDS, parsed);
  }
  return Math.max(MIN_POLL_SECONDS, fallback);
}

/** Returns the feeds scheduled for polling under the given configuration. */
export function activeFeedsFor(config: Pick<WorkerConfig, "multiSourceEnabled">): FeedName[] {
  return config.multiSourceEnabled ? [...ALL_FEEDS] : [...BMKG_TEWS_FEEDS];
}

export function loadConfig(env: Env = process.env): WorkerConfig {
  const databaseUrl = env.DATABASE_URL;
  const redisUrl = env.REDIS_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL belum diisi");
  if (!redisUrl) throw new Error("REDIS_URL belum diisi");
  const retentionDays = number(env.RETENTION_DAYS) ?? 0;
  const eventLogHours = number(env.EVENT_LOG_RETENTION_HOURS) ?? DEFAULT_EVENT_LOG_RETENTION_HOURS;
  const multiSourceEnabled = boolFlag(env.MULTI_SOURCE_ENABLED, true);
  const emscWsEnabled = multiSourceEnabled && boolFlag(env.EMSC_WS_ENABLED, true);
  return {
    databaseUrl,
    redisUrl,
    bmkgBaseUrl: env.BMKG_BASE_URL?.trim() || DEFAULT_BMKG_BASE_URL,
    multiSourceEnabled,
    emscWsEnabled,
    pollIntervalsSeconds: {
      autogempa: bmkgPollSeconds(env, "BMKG_POLL_AUTOGEMPA_SECONDS", POLL_INTERVAL_SECONDS.autogempa),
      gempaterkini: bmkgPollSeconds(env, "BMKG_POLL_GEMPATERKINI_SECONDS", POLL_INTERVAL_SECONDS.gempaterkini),
      gempadirasakan: bmkgPollSeconds(env, "BMKG_POLL_GEMPADIRASAKAN_SECONDS", POLL_INTERVAL_SECONDS.gempadirasakan),
      inatews: sourcePollSeconds(
        env,
        ["POLL_INATEWS_SECONDS", "BMKG_POLL_INATEWS_SECONDS"],
        POLL_INTERVAL_SECONDS.inatews,
      ),
      usgs: sourcePollSeconds(env, ["POLL_USGS_SECONDS"], POLL_INTERVAL_SECONDS.usgs),
      emsc: sourcePollSeconds(env, ["POLL_EMSC_SECONDS"], POLL_INTERVAL_SECONDS.emsc),
      gfz: sourcePollSeconds(env, ["POLL_GFZ_SECONDS"], POLL_INTERVAL_SECONDS.gfz),
    },
    logLevel: env.LOG_LEVEL ?? "info",
    retentionDays: retentionDays > 0 ? retentionDays : 0,
    eventLogRetentionHours: eventLogHours > 0 ? eventLogHours : DEFAULT_EVENT_LOG_RETENTION_HOURS,
    regionBackfill: env.REGION_BACKFILL?.trim().toLowerCase() !== "off",
  };
}
