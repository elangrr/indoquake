"use client";

import type { SourceHealthState, SourceStatusItem } from "@indoquake/shared";
import { formatZoned } from "@indoquake/regions/meta";
import { useSources } from "@/lib/use-sources";
import { ErrorState } from "./error-state";

const HEALTH_META: Record<
  SourceHealthState,
  { label: string; dotClass: string; textClass: string }
> = {
  ok: { label: "Aktif", dotClass: "bg-ok", textClass: "text-ok" },
  degraded: { label: "Tertunda", dotClass: "bg-warn", textClass: "text-warn" },
  down: { label: "Gangguan", dotClass: "bg-danger", textClass: "text-danger" },
  unknown: { label: "Siaga", dotClass: "bg-muted", textClass: "text-muted" },
};

function roleLabel(source: SourceStatusItem): string {
  if (source.tsunamiAuthority) return "Otoritas primer & tsunami";
  if (source.role === "primary") return "Otoritas primer Indonesia";
  if (source.role === "volcano") return "Otoritas gunung api";
  return "Konfirmasi lintas lembaga";
}

export function SourcesView() {
  const result = useSources();

  return (
    <div className="space-y-8 px-4 pb-12">
      <div aria-live="polite" aria-busy={result.status === "loading"}>
        {result.status === "loading" && (
          <div className="space-y-6" aria-hidden="true">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {Array.from({ length: 4 }, (_, index) => (
                <div key={index} className="h-20 rounded-sm border border-border bg-surface p-3" />
              ))}
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
              {Array.from({ length: 6 }, (_, index) => (
                <div key={index} className="h-52 rounded-md border border-border bg-surface p-4" />
              ))}
            </div>
          </div>
        )}

        {result.status === "error" && <ErrorState onRetry={result.retry} />}

        {result.status === "ready" && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3 border-y border-border py-3 text-xs text-muted">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-medium text-foreground">
                  Mode:{" "}
                  {result.data.mode === "database"
                    ? "Basis data & worker latar belakang"
                    : "Agregasi langsung multi-lembaga"}
                </span>
                <span aria-hidden="true">·</span>
                <span className="num">
                  Diperbarui {formatZoned(result.data.updatedAt, "WIB", "dateTime")}
                </span>
              </div>
              <button
                type="button"
                onClick={result.retry}
                className="min-h-11 min-w-11 rounded-sm border border-border bg-surface px-4 text-xs font-medium text-foreground transition-colors duration-150 hover:bg-surface-2"
              >
                Periksa ulang
              </button>
            </div>

            <section aria-label="Ringkasan sumber data">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-sm border border-border bg-surface p-3">
                  <p className="text-xs text-muted">Sumber aktif</p>
                  <p className="num mt-1 text-2xl font-semibold text-foreground">
                    {result.data.summary.healthySources}/{result.data.summary.totalSources}
                  </p>
                </div>
                <div className="rounded-sm border border-border bg-surface p-3">
                  <p className="text-xs text-muted">Gempa terpantau</p>
                  <p className="num mt-1 text-2xl font-semibold text-foreground">
                    {result.data.summary.totalEvents.toLocaleString("id-ID")}
                  </p>
                </div>
                <div className="rounded-sm border border-border bg-surface p-3">
                  <p className="text-xs text-muted">Terkonfirmasi multi-lembaga</p>
                  <p className="num mt-1 text-2xl font-semibold text-ok">
                    {result.data.summary.multiSourceEvents.toLocaleString("id-ID")}
                  </p>
                </div>
                <div className="rounded-sm border border-border bg-surface p-3">
                  <p className="text-xs text-muted">Otoritas tsunami resmi</p>
                  <p className="mt-1 text-lg font-semibold text-foreground">BMKG</p>
                </div>
              </div>
            </section>

            <section aria-labelledby="daftar-sumber">
              <h2 id="daftar-sumber" className="mb-3 text-xl font-semibold text-foreground">
                Lembaga &amp; layanan data
              </h2>
              <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
                {result.data.sources.map((source) => {
                  const health = HEALTH_META[source.status];
                  return (
                    <li
                      key={source.id}
                      data-source-id={source.id}
                      className="flex flex-col justify-between rounded-md border border-border bg-surface p-4"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <span className="num inline-block rounded-sm border border-border bg-surface-2 px-1.5 py-0.5 text-xs font-medium text-foreground">
                              {source.agency}
                            </span>
                            <h3 className="mt-2 text-base font-semibold text-foreground">{source.name}</h3>
                          </div>
                          <span className={`inline-flex shrink-0 items-center gap-1.5 text-xs font-medium ${health.textClass}`}>
                            <span aria-hidden="true" className={`h-2 w-2 rounded-full ${health.dotClass}`} />
                            {health.label}
                          </span>
                        </div>

                        <p className="mt-1 text-xs font-medium text-muted">{roleLabel(source)}</p>
                        <p className="mt-2 text-sm text-muted">{source.description}</p>

                        <dl className="num mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
                          <dt className="text-muted">Latensi</dt>
                          <dd className="text-foreground">
                            {source.latencyMs !== null ? `${Math.round(source.latencyMs)} ms` : "Belum diukur"}
                          </dd>
                          <dt className="text-muted">Data tercatat</dt>
                          <dd className="text-foreground">{source.events.toLocaleString("id-ID")}</dd>
                          {source.intervalSeconds ? (
                            <>
                              <dt className="text-muted">Interval cek</dt>
                              <dd className="text-foreground">{source.intervalSeconds} detik</dd>
                            </>
                          ) : null}
                          <dt className="text-muted">Terakhir sukses</dt>
                          <dd className="text-foreground">
                            {source.lastOkAt ? formatZoned(source.lastOkAt, "WIB", "dateTime") : "Belum tersedia"}
                          </dd>
                          {source.feeds && source.feeds.length > 0 && (
                            <>
                              <dt className="text-muted">Feed</dt>
                              <dd className="text-foreground">{source.feeds.join(", ")}</dd>
                            </>
                          )}
                        </dl>

                        {source.error && (
                          <p className="mt-3 rounded-sm border border-danger/40 bg-danger-soft px-2.5 py-1.5 text-xs text-danger">
                            Catatan: {source.error}
                          </p>
                        )}
                      </div>

                      {source.url && (
                        <div className="mt-4 border-t border-border pt-2">
                          <a
                            href={source.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex min-h-11 items-center text-xs font-medium text-foreground underline underline-offset-4 hover:text-signal"
                          >
                            Buka sumber resmi
                          </a>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          </div>
        )}
      </div>

      <section aria-labelledby="otoritas-tsunami" className="border-t border-border pt-6">
        <h2 id="otoritas-tsunami" className="text-xl font-semibold text-foreground">
          Otoritas resmi peringatan tsunami
        </h2>
        <div className="mt-3 max-w-prose border-l-2 border-ok bg-surface px-4 py-3 text-sm text-foreground">
          <p className="font-semibold">
            BMKG (TEWS &amp; InaTEWS) adalah satu-satunya otoritas resmi peringatan tsunami di Indonesia.
          </p>
          <p className="mt-2 leading-relaxed text-muted">
            Data seismik dari lembaga internasional (USGS ComCat, GFZ GEOFON, dan EMSC/CSEM) digunakan semata-mata
            untuk mempercepat deteksi awal dan memverifikasi kejadian secara lintas lembaga. Lembaga internasional
            tersebut tidak pernah menerbitkan atau menimpa status potensi tsunami Indonesia di Indoquake.
          </p>
          <p className="mt-2 leading-relaxed text-muted">
            Perhitungan energi seismik, klasifikasi zona kedalaman subduksi, radius guncangan model, dan waktu tiba
            gelombang P/S di Indoquake selalu ditandai sebagai <strong className="text-foreground">Estimasi</strong>.
          </p>
        </div>
      </section>

      <section aria-labelledby="metode-deduplikasi" className="border-t border-border pt-6">
        <h2 id="metode-deduplikasi" className="text-xl font-semibold text-foreground">
          Penggabungan &amp; deduplikasi lintas lembaga
        </h2>
        <div className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="rounded-sm border border-border bg-surface p-4">
            <h3 className="text-sm font-semibold text-foreground">Pencocokan ruang &amp; waktu</h3>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              Laporan gempa dari sumber berbeda digabungkan menjadi satu kejadian apabila selisih waktu kejadian
              berada dalam batas <span className="num text-foreground">90 detik</span>, jarak episentrum{" "}
              <span className="num text-foreground">≤ 85 km</span>, dan selisih magnitudo{" "}
              <span className="num text-foreground">≤ 1,3</span>. Setiap lembaga yang mendeteksi kejadian yang sama
              dicatat sebagai lencana konfirmasi.
            </p>
          </div>
          <div className="rounded-sm border border-border bg-surface p-4">
            <h3 className="text-sm font-semibold text-foreground">Hierarki otoritas parameter</h3>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              Parameter utama (magnitudo, kedalaman, koordinat, dan keterangan wilayah) mengikuti urutan prioritas:{" "}
              <span className="num text-foreground">BMKG TEWS &gt; BMKG InaTEWS &gt; GFZ &gt; USGS &gt; EMSC</span>.
              Saat BMKG menerbitkan data resmi, data lembaga sekunder hanya menambahkan konfirmasi tanpa menimpa
              parameter resmi BMKG.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
