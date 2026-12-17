"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { VolcanoListResponse } from "@indoquake/shared";

export interface VolcanoesState {
  status: "idle" | "loading" | "ready" | "error";
  data: VolcanoListResponse | null;
  error: string | null;
  retry: () => void;
}

const FALLBACK_ERROR = "Data gunung api belum bisa dimuat.";

/**
 * Lazy-fetches `/api/v1/volcanoes` only when `enabled` is true.
 * Preserves LCP and avoids extra requests on the home page until the user enables the overlay.
 */
export function useVolcanoes(enabled: boolean, query = ""): VolcanoesState {
  const [attempt, setAttempt] = useState(0);
  const fetchedKeyRef = useRef<string | null>(null);
  const [result, setResult] = useState<{
    key: string;
    status: "ready" | "error";
    data: VolcanoListResponse | null;
    error: string | null;
  } | null>(null);

  const url = `/api/v1/volcanoes${query}`;
  const key = `${attempt}:${url}`;

  useEffect(() => {
    if (!enabled) return;
    if (fetchedKeyRef.current === key) return;

    const controller = new AbortController();
    fetch(url, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        const body = (await response.json().catch(() => null)) as VolcanoListResponse | null;
        fetchedKeyRef.current = key;
        if (!response.ok || !body || !Array.isArray(body.data)) {
          setResult({ key, status: "error", data: null, error: FALLBACK_ERROR });
          return;
        }
        setResult({ key, status: "ready", data: body, error: null });
      })
      .catch((err: unknown) => {
        if ((err as Error)?.name === "AbortError") return;
        fetchedKeyRef.current = key;
        setResult({ key, status: "error", data: null, error: FALLBACK_ERROR });
      });

    return () => controller.abort();
  }, [enabled, url, key]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  if (!enabled) {
    return {
      status: result?.status === "ready" ? "ready" : "idle",
      data: result?.data ?? null,
      error: null,
      retry,
    };
  }

  if (result && result.key === key) {
    return {
      status: result.status,
      data: result.data,
      error: result.error,
      retry,
    };
  }

  return {
    status: "loading",
    data: result?.data ?? null,
    error: null,
    retry,
  };
}
