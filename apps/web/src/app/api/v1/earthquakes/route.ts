import { apiError, json, listEarthquakesResponse, pageMeta, parseListParams } from "@indoquake/api";
import { getDb } from "@/lib/db";
import { getLiveSnapshot, isLiveFallbackEnabled, listLiveEarthquakes } from "@/lib/live-aggregator";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const parsed = parseListParams(new URL(request.url).searchParams);
  if (!parsed.ok) return apiError(400, parsed.error);
  try {
    return json(await listEarthquakesResponse(getDb(), parsed.query));
  } catch {
    if (!isLiveFallbackEnabled()) {
      return apiError(503, "Data belum bisa dimuat");
    }
    try {
      const snapshot = await getLiveSnapshot();
      const { data, total } = listLiveEarthquakes(snapshot, parsed.query);
      return json({
        data,
        meta: pageMeta(total, parsed.query.page, parsed.query.limit, data.length),
      });
    } catch {
      return apiError(503, "Data belum bisa dimuat");
    }
  }
}
