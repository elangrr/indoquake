"use client";

import type { SourcesStatusResponse } from "@indoquake/shared";
import { useApi } from "./use-api";

/** Fetches live multi-source health and latency metrics from `/api/v1/sources`. */
export function useSources() {
  return useApi<SourcesStatusResponse>("/api/v1/sources");
}
