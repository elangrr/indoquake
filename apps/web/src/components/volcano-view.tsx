"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import type {
  EarthquakeEvent,
  EarthquakeListResponse,
  VolcanoAlertLevel,
  VolcanoItem,
} from "@indoquake/shared";
import { haversineKm } from "@indoquake/geo";
import { formatZoned } from "@indoquake/regions/meta";
import { useVolcanoes } from "@/lib/use-volcanoes";
import { useApi } from "@/lib/use-api";
import { MAGMA_URL } from "@/lib/site";
import { formatEventTime } from "@/lib/event-time";
import { ErrorState } from "./error-state";

type LevelFilter = "all" | "active" | "4" | "3" | "2" | "1";

const LEVEL_FILTERS: { id: LevelFilter; label: string }[] = [
  { id: "all", label: "Semua" },
  { id: "active", label: "Aktif (II–IV)" },
  { id: "4", label: "Awas (IV)" },
  { id: "3", label: "Siaga (III)" },
  { id: "2", label: "Waspada (II)" },
  { id: "1", label: "Normal (I)" },
];

const LEVEL_META: Record<
  VolcanoAlertLevel,
  { roman: string; badgeClass: string; borderAccent: string; dotClass: string }
> = {
  4: {
    roman: "IV",
    badgeClass: "border-danger bg-danger-soft text-danger",
    borderAccent: "border-l-danger",
    dotClass: "bg-danger",
  },
  3: {
    roman: "III",
    badgeClass: "border-signal/60 bg-surface text-signal",
    borderAccent: "border-l-signal",
    dotClass: "bg-signal",
  },
  2: {
    roman: "II",
    badgeClass: "border-warn/60 bg-surface text-warn",
    borderAccent: "border-l-warn",
    dotClass: "bg-warn",
  },
  1: {
    roman: "I",
    badgeClass: "border-border bg-surface text-muted",
    borderAccent: "border-l-border",
    dotClass: "bg-ok",
  },
};

const NEAREST_QUAKE_MAX_KM = 350;

function findNearestQuake(
  volcano: VolcanoItem,
  quakes: EarthquakeEvent[],
): { event: EarthquakeEvent; km: number } | null {
  let best: { event: EarthquakeEvent; km: number } | null = null;
  for (const event of quakes) {
    const km = haversineKm(
      { latitude: volcano.latitude, longitude: volcano.longitude },
      { latitude: event.latitude, longitude: event.longitude },
    );
    if (km <= NEAREST_QUAKE_MAX_KM && (!best || km < best.km)) {
      best = { event, km };
    }
  }
  return best;
}

export function VolcanoView() {
  const volcanoes = useVolcanoes(true, "");
  const recentQuakes = useApi<EarthquakeListResponse>("/api/v1/earthquakes?limit=100");
  const [levelFilter, setLevelFilter] = useState<LevelFilter>("active");
  const [query, setQuery] = useState("");

  const quakes = useMemo(
    () => (recentQuakes.status === "ready" ? recentQuakes.data.data : []),
    [recentQuakes],
  );

  const filtered = useMemo(() => {
    const list = volcanoes.data?.data ?? [];
    const normalizedQuery = query.trim().toLowerCase();
    return list
      .filter((item) => {
        if (levelFilter === "active" && item.level < 2) return false;
        if (
          (levelFilter === "1" || levelFilter === "2" || levelFilter === "3" || levelFilter === "4") &&
          String(item.level) !== levelFilter
        ) {
          return false;
        }
        if (!normalizedQuery) return true;
        return (
          item.name.toLowerCase().includes(normalizedQuery) ||
          item.province.toLowerCase().includes(normalizedQuery) ||
          item.region.toLowerCase().includes(normalizedQuery)
        );
      })
      .sort((a, b) => (b.level !== a.level ? b.level - a.level : a.name.localeCompare(b.name, "id")));
  }, [volcanoes.data, levelFilter, query]);

  const counts = volcanoes.data?.meta.counts ?? { awas: 0, siaga: 0, waspada: 0, normal: 0 };

  return (
    <div className="space-y-6 px-4 pb-12">
      <div className="flex flex-wrap items-center justify-between gap-3 border-y border-border py-3 text-xs text-muted">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-medium text-foreground">
            {volcanoes.data?.meta.source ?? "PVMBG / MAGMA Indonesia (Kementerian ESDM)"}
          </span>
          {volcanoes.data && (
            <>
              <span aria-hidden="true">·</span>
              <span className={volcanoes.data.meta.live ? "font-medium text-ok" : "text-muted"}>
                {volcanoes.data.meta.live ? "Terhubung langsung ke MAGMA" : "Katalog cadangan PVMBG"}
              </span>
              <span aria-hidden="true">·</span>
              <span className="num">
                Diperbarui {formatZoned(volcanoes.data.meta.updatedAt, "WIB", "dateTime")}
              </span>
            </>
          )}
        </div>
        <a
          href={MAGMA_URL}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-11 items-center font-medium text-foreground underline underline-offset-4 hover:text-signal"
        >
          Buka MAGMA Indonesia resmi
        </a>
      </div>

      <section aria-label="Ringkasan tingkat aktivitas">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {(
            [
              { id: "4", title: "Awas", sub: "Level IV", count: counts.awas, tone: "text-danger", border: "border-l-danger" },
              { id: "3", title: "Siaga", sub: "Level III", count: counts.siaga, tone: "text-signal", border: "border-l-signal" },
              { id: "2", title: "Waspada", sub: "Level II", count: counts.waspada, tone: "text-warn", border: "border-l-warn" },
              { id: "1", title: "Normal", sub: "Level I", count: counts.normal, tone: "text-ok", border: "border-l-ok" },
            ] as const
          ).map((card) => {
            const active = levelFilter === card.id;
            return (
              <button
                key={card.id}
                type="button"
                aria-pressed={active}
                onClick={() => setLevelFilter((current) => (current === card.id ? "all" : card.id))}
                className={`min-h-11 rounded-sm border border-border border-l-4 ${card.border} bg-surface p-3 text-left transition-colors duration-150 hover:bg-surface-2 ${
                  active ? "ring-2 ring-foreground" : ""
                }`}
              >
                <span className="block text-xs text-muted">{card.sub}</span>
                <span className="mt-1 flex items-baseline justify-between gap-2">
                  <span className={`text-sm font-semibold ${card.tone}`}>{card.title}</span>
                  <span className="num text-2xl font-semibold text-foreground">{card.count}</span>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <section aria-label="Pencarian dan saringan gunung api" className="space-y-3">
        <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <div role="group" aria-label="Saring tingkat aktivitas" className="flex flex-wrap gap-2">
            {LEVEL_FILTERS.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={item.id === levelFilter}
                onClick={() => setLevelFilter(item.id)}
                className={`min-h-11 min-w-11 rounded-sm border px-3 text-sm transition-colors duration-150 ${
                  item.id === levelFilter
                    ? "border-foreground bg-foreground text-background"
                    : "border-border bg-surface text-muted hover:border-foreground hover:text-foreground"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <label className="block w-full text-sm text-muted md:w-72">
            Cari gunung api atau provinsi
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Contoh: Merapi, Jawa Timur"
              className="mt-1 block min-h-11 w-full rounded-sm border border-border bg-surface px-3 text-base text-foreground placeholder:text-muted"
            />
          </label>
        </div>
      </section>

      <div aria-live="polite" aria-busy={volcanoes.status === "loading"}>
        {volcanoes.status === "loading" && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-hidden="true">
            {Array.from({ length: 6 }, (_, index) => (
              <div key={index} className="h-44 rounded-md border border-border bg-surface p-4">
                <div className="h-5 w-1/2 rounded-sm bg-surface-2" />
                <div className="mt-3 h-4 w-2/3 rounded-sm bg-surface-2" />
                <div className="mt-2 h-4 w-1/3 rounded-sm bg-surface-2" />
              </div>
            ))}
          </div>
        )}

        {volcanoes.status === "error" && <ErrorState onRetry={volcanoes.retry} />}

        {volcanoes.status === "ready" && (
          <>
            <p className="num mb-3 text-xs text-muted" data-testid="volcano-count">
              Menampilkan {filtered.length} dari {volcanoes.data?.meta.total ?? filtered.length} gunung api terpantau
            </p>
            {filtered.length === 0 ? (
              <p className="rounded-sm border border-border bg-surface px-4 py-8 text-sm text-muted">
                Tidak ada gunung api yang cocok dengan saringan ini.
              </p>
            ) : (
              <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {filtered.map((volcano) => {
                  const meta = LEVEL_META[volcano.level];
                  const nearest = findNearestQuake(volcano, quakes);
                  return (
                    <li
                      key={volcano.slug}
                      data-volcano-slug={volcano.slug}
                      className={`flex flex-col justify-between rounded-md border border-border border-l-4 ${meta.borderAccent} bg-surface p-4`}
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <h2 className="text-base font-semibold text-foreground">{volcano.name}</h2>
                          <span
                            className={`num shrink-0 rounded-sm border px-2 py-0.5 text-xs font-semibold ${meta.badgeClass}`}
                          >
                            Level {meta.roman} · {volcano.status}
                          </span>
                        </div>
                        <p className="mt-1 text-sm text-muted">
                          {volcano.province} · {volcano.region}
                        </p>
                        <dl className="num mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
                          <dt className="text-muted">Ketinggian</dt>
                          <dd className="text-foreground">{volcano.elevationM.toLocaleString("id-ID")} mdpl</dd>
                          <dt className="text-muted">Koordinat</dt>
                          <dd className="text-foreground">
                            {volcano.latitude.toFixed(2)}, {volcano.longitude.toFixed(2)}
                          </dd>
                        </dl>
                      </div>

                      <div className="mt-4 border-t border-border pt-3 text-xs">
                        {nearest ? (
                          <div>
                            <p className="text-muted">
                              Gempa terdekat tercatat <span className="font-medium">(Estimasi)</span>
                            </p>
                            <Link
                              href={`/gempa/${nearest.event.eventKey}`}
                              className="mt-1 inline-flex min-h-11 items-center gap-2 text-foreground underline underline-offset-4 hover:text-signal"
                            >
                              <span className="num font-semibold">M{nearest.event.magnitude.toFixed(1)}</span>
                              <span className="num text-muted">
                                ~{Math.round(nearest.km).toLocaleString("id-ID")} km · {formatEventTime(nearest.event, "clock")}
                              </span>
                            </Link>
                          </div>
                        ) : (
                          <p className="text-muted">
                            Tidak ada gempa terbaru dalam radius {NEAREST_QUAKE_MAX_KM} km.
                          </p>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </div>

      <section className="border-t border-border pt-6 text-xs text-muted">
        <p className="max-w-prose leading-relaxed">
          Status tingkat aktivitas gunung api (Level I Normal, Level II Waspada, Level III Siaga, Level IV Awas)
          bersumber resmi dari Pusat Vulkanologi dan Mitigasi Bencana Geologi (PVMBG), Badan Geologi, Kementerian ESDM
          melalui MAGMA Indonesia. Jarak gempa terdekat merupakan estimasi geometris dari episentrum terbaru yang
          tercatat dan tidak menandakan aktivitas vulkanik secara langsung.
        </p>
      </section>
    </div>
  );
}
