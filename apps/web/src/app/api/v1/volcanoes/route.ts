import { apiError, json } from "@indoquake/api";
import { filterVolcanoResponse, getLiveVolcanoes } from "@/lib/live-aggregator";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const VOLCANO_CACHE_HEADER = {
  "cache-control": "public, max-age=60, stale-while-revalidate=240",
};

function parseLevelParam(value: string | null): number | null | "invalid" {
  if (value === null || value.trim() === "") return null;
  const parsed = Number(value.trim());
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 4) return "invalid";
  return parsed;
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;

  const level = parseLevelParam(params.get("level"));
  if (level === "invalid") return apiError(400, "Parameter tidak valid: level");

  const minLevel = parseLevelParam(params.get("minLevel"));
  if (minLevel === "invalid") return apiError(400, "Parameter tidak valid: minLevel");

  const rawQ = params.get("q");
  const q = rawQ !== null && rawQ.trim() !== "" ? rawQ.trim() : undefined;
  if (q && q.length > 60) return apiError(400, "Parameter tidak valid: q");

  try {
    const snapshot = await getLiveVolcanoes();
    const response = filterVolcanoResponse(snapshot, {
      level: level ?? undefined,
      minLevel: minLevel ?? undefined,
      q,
    });
    return json(response, 200, VOLCANO_CACHE_HEADER);
  } catch {
    return apiError(503, "Data gunung api belum bisa dimuat");
  }
}
