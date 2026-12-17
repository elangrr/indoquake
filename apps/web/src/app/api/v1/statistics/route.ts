import { apiError, getStatistics, json, parseAreaFilters, SingleFlightCache } from "@indoquake/api";
import { getDb } from "@/lib/db";
import { getLiveSnapshot, getLiveStatistics, isLiveFallbackEnabled } from "@/lib/live-aggregator";
import { parsePeriod } from "@/lib/period";

export const dynamic = "force-dynamic";

const STATS_CACHE_TTL_MS = 30_000;
const STATS_CACHE_MAX_ENTRIES = 128;

const globalForStats = globalThis as unknown as {
  indoquakeStatsCache?: SingleFlightCache<string, unknown>;
};

function getStatsCache(): SingleFlightCache<string, unknown> {
  if (!globalForStats.indoquakeStatsCache) {
    globalForStats.indoquakeStatsCache = new SingleFlightCache<string, unknown>({
      ttlMs: STATS_CACHE_TTL_MS,
      maxEntries: STATS_CACHE_MAX_ENTRIES,
    });
  }
  return globalForStats.indoquakeStatsCache;
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const period = parsePeriod(params.get("period") ?? undefined);
  const parsed = parseAreaFilters(params);
  if (!parsed.ok) return apiError(400, parsed.error);
  const { provinceSlug, area } = parsed.filters;

  const load = async () => {
    try {
      return await getStatistics(getDb(), {
        period: period.id,
        fromUtc: period.fromUtc,
        provinceSlug,
        area,
      });
    } catch (error) {
      if (!isLiveFallbackEnabled()) throw error;
      const snapshot = await getLiveSnapshot();
      return getLiveStatistics(snapshot, {
        period: period.id,
        fromUtc: period.fromUtc,
        provinceSlug,
        area,
      });
    }
  };

  try {
    const bypassCache = process.env.NODE_ENV === "test" || Boolean(process.env.VITEST);
    const cacheKey = `${period.id}|${provinceSlug ?? ""}|${area ?? ""}`;
    const body = bypassCache ? await load() : await getStatsCache().getOrLoad(cacheKey, load);
    return json(body);
  } catch {
    return apiError(503, "Data belum bisa dimuat");
  }
}
