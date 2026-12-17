import { apiError, json } from "@indoquake/api";
import { getSourcesStatus } from "@/lib/queries";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const SOURCES_CACHE_HEADER = {
  "cache-control": "public, max-age=10, stale-while-revalidate=20",
};

export async function GET() {
  try {
    const status = await getSourcesStatus();
    return json(status, 200, SOURCES_CACHE_HEADER);
  } catch {
    return apiError(503, "Status sumber belum bisa dimuat");
  }
}
