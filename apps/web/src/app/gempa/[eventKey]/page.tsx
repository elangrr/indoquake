import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  BMKG_ATTRIBUTION,
  MULTI_SOURCE_ATTRIBUTION,
  SAFETY_DISCLAIMER,
} from "@indoquake/shared";
import {
  classifyDepthZone,
  estimateSeismicEnergy,
  parseMmiString,
} from "@indoquake/earthquake";
import { UNKNOWN_AREA_LABEL } from "@indoquake/regions/meta";
import { MagBadge } from "@/components/mag-badge";
import {
  resolveEventAgencies,
  resolveSourceCount,
  SourceBadges,
} from "@/components/source-badges";
import { loadEarthquakeDetail } from "@/lib/detail";
import { formatMagnitude } from "@/lib/magnitude";
import { eventAreaLabel, formatEventTime } from "@/lib/event-time";

export const dynamic = "force-dynamic";

const FIELD_LABELS: Record<string, string> = {
  magnitude: "Magnitudo",
  depthKm: "Kedalaman",
  latitude: "Lintang",
  longitude: "Bujur",
  eventTimeUtc: "Waktu",
  regionName: "Wilayah",
  potentialText: "Status potensi",
  feltText: "Laporan dirasakan",
  shakemapUrl: "ShakeMap",
  tsunamiPotential: "Potensi tsunami",
};

const MAX_DEPTH_SCALE_KM = 600;

function formatJoulesId(joules: number): string {
  if (!Number.isFinite(joules) || joules <= 0) return "0 J";
  const exponent = Math.floor(Math.log10(joules));
  const mantissa = joules / 10 ** exponent;
  const formattedMantissa = mantissa.toFixed(2).replace(".", ",");
  return `${formattedMantissa} × 10^${exponent} J`;
}

type Params = { params: Promise<{ eventKey: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { eventKey } = await params;
  const event = await loadEarthquakeDetail(eventKey);
  if (!event) return { title: "Gempa tidak ditemukan" };
  const title = `M${formatMagnitude(event.magnitude)} ${event.regionName}`;
  return {
    title,
    description: `Gempa M${formatMagnitude(event.magnitude)} kedalaman ${event.depthKm} km, ${formatEventTime(event, "dateTime")}. Sumber data: BMKG dan lintas lembaga.`,
    openGraph: { title },
  };
}

function Section({ title, tag, children }: { title: string; tag?: "Resmi BMKG" | "Estimasi"; children: React.ReactNode }) {
  return (
    <section className="border-t border-border py-6">
      <h2 className="flex flex-wrap items-center gap-3 text-base font-semibold text-foreground">
        {title}
        {tag && <span className="rounded-sm border border-border px-1.5 text-xs font-medium text-muted">{tag}</span>}
      </h2>
      <div className="mt-3">{children}</div>
    </section>
  );
}

export default async function EarthquakeDetailPage({ params }: Params) {
  const { eventKey } = await params;
  const event = await loadEarthquakeDetail(eventKey);
  if (!event) notFound();

  const agencies = resolveEventAgencies(event);
  const sourceCount = resolveSourceCount(event);
  const hasBmkg = agencies.includes("BMKG") || agencies.includes("InaTEWS");
  const energy = estimateSeismicEnergy(event.magnitude);
  const depthZone = classifyDepthZone(event.depthKm);
  const clampedDepth = Math.min(MAX_DEPTH_SCALE_KM, Math.max(0, event.depthKm));
  const depthX = Math.max(4, Math.min(596, Math.round((clampedDepth / MAX_DEPTH_SCALE_KM) * 600)));

  const feltReports = [...(event.feltReports ?? [])].sort(
    (a, b) => (parseMmiString(b.mmi)?.max ?? 0) - (parseMmiString(a.mmi)?.max ?? 0),
  );
  const facts = [
    { label: "Waktu", value: formatEventTime(event, "long") },
    { label: "Waktu UTC", value: `${event.eventTimeUtc.slice(0, 19).replace("T", " ")} UTC` },
    { label: "Kedalaman", value: `${event.depthKm} km (${depthZone.label})` },
    { label: "Koordinat", value: `${event.latitude.toFixed(2)}, ${event.longitude.toFixed(2)}` },
    { label: "Wilayah", value: eventAreaLabel(event) ?? UNKNOWN_AREA_LABEL },
    ...(event.magType ? [{ label: "Tipe magnitudo", value: event.magType }] : []),
  ];
  const tsunamiText =
    event.tsunamiPotential === true
      ? "Berpotensi tsunami. Ikuti arahan resmi BMKG dan BPBD."
      : event.tsunamiPotential === false
        ? "Tidak berpotensi tsunami."
        : "Belum ada informasi potensi tsunami dari BMKG.";

  return (
    <article className="mx-auto w-full max-w-screen-md px-4 pb-12">
      <nav aria-label="Lokasi halaman" className="pt-6 text-sm">
        <Link href="/" className="inline-flex min-h-11 items-center text-muted underline underline-offset-4 hover:text-foreground">
          Beranda
        </Link>
      </nav>
      <header className="pt-2 pb-6">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <MagBadge magnitude={event.magnitude} size="lg" />
          <SourceBadges event={event} variant="inline" showConsensus />
        </div>
        <h1 className="mt-3 text-2xl leading-snug font-semibold text-foreground sm:text-4xl">{event.regionName}</h1>
        <p className="num mt-2 text-sm text-muted">{formatEventTime(event, "dateTime")}</p>
      </header>

      <Section title="Parameter gempa" tag={hasBmkg ? "Resmi BMKG" : undefined}>
        <dl className="num grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
          {facts.map((fact) => (
            <div key={fact.label} className="contents">
              <dt className="text-muted">{fact.label}</dt>
              <dd className="text-foreground">{fact.value}</dd>
            </div>
          ))}
        </dl>
      </Section>

      <Section title="Konfirmasi lintas lembaga">
        <div className="space-y-3">
          <SourceBadges event={event} variant="full" showConsensus />
          <p className="text-sm text-muted">
            {sourceCount >= 2
              ? `Kejadian ini tercatat oleh ${sourceCount} lembaga pemantau seismik. Parameter utama dan status tsunami tetap mengacu pada otoritas resmi BMKG.`
              : "Tercatat oleh satu lembaga pemantau seismik."}
          </p>
          {event.feeds.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-muted">Feed tercatat:</span>
              {event.feeds.map((feed) => (
                <span key={feed} className="num rounded-sm border border-border bg-surface px-1.5 py-0.5 text-foreground">
                  {feed}
                </span>
              ))}
            </div>
          )}
        </div>
      </Section>

      <Section title="Estimasi energi & profil kedalaman" tag="Estimasi">
        <div className="space-y-4">
          <dl className="num grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
            <dt className="text-muted">Energi seismik</dt>
            <dd className="text-foreground">
              {energy.label} <span className="text-muted">({formatJoulesId(energy.joules)})</span>
            </dd>
            <dt className="text-muted">Zona kedalaman</dt>
            <dd className="text-foreground">
              {depthZone.label} ({event.depthKm} km)
            </dd>
          </dl>
          <p className="max-w-prose text-sm text-muted">{depthZone.description}</p>

          <figure className="rounded-sm border border-border bg-surface p-4">
            <svg
              role="img"
              aria-label={`Profil kedalaman subduksi 0 sampai 600 km: hiposenter pada kedalaman ${event.depthKm} km (${depthZone.label})`}
              viewBox="0 0 600 44"
              className="h-11 w-full"
              preserveAspectRatio="none"
            >
              {/* Dangkal: 0-60 km (10%), Menengah: 60-300 km (40%), Dalam: 300-600 km (50%) */}
              <rect x="0" y="14" width="60" height="16" fill="var(--signal)" fillOpacity="0.32" />
              <rect x="60" y="14" width="240" height="16" fill="var(--warn)" fillOpacity="0.28" />
              <rect x="300" y="14" width="300" height="16" fill="var(--wave-p)" fillOpacity="0.28" />
              <line x1="60" y1="10" x2="60" y2="34" stroke="var(--rule)" strokeWidth="1.5" />
              <line x1="300" y1="10" x2="300" y2="34" stroke="var(--rule)" strokeWidth="1.5" />
              <rect x="0.5" y="14.5" width="599" height="15" fill="none" stroke="var(--rule)" strokeWidth="1" />
              <rect x={depthX - 2} y="4" width="4" height="36" rx="1" fill="var(--signal)" />
              <rect x={depthX - 5} y="16" width="10" height="12" rx="1.5" fill="var(--signal)" stroke="var(--surface)" strokeWidth="1.5" />
            </svg>
            <figcaption className="mt-2 space-y-1 text-xs text-muted">
              <div className="num flex justify-between gap-2">
                <span>0 km (Permukaan)</span>
                <span>60 km</span>
                <span>300 km</span>
                <span>600 km</span>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1">
                <span>Dangkal: &lt;60 km</span>
                <span>Menengah: 60–300 km</span>
                <span>Dalam: &gt;300 km</span>
              </div>
            </figcaption>
          </figure>
        </div>
      </Section>

      <Section title="Status tsunami" tag="Resmi BMKG">
        <p className={`text-base ${event.tsunamiPotential ? "font-semibold text-danger" : "text-foreground"}`}>{tsunamiText}</p>
        {event.potentialText && <p className="mt-1 text-sm text-muted">BMKG: {event.potentialText}</p>}
        <p className="mt-4 max-w-prose text-sm text-muted">{SAFETY_DISCLAIMER}</p>
      </Section>

      <Section title="Laporan dirasakan" tag="Resmi BMKG">
        {feltReports.length > 0 ? (
          <ul className="flex flex-wrap gap-2">
            {feltReports.map((report, index) => (
              <li key={`${report.mmi}-${report.place}-${index}`} className="rounded-sm border border-border px-2 py-1 text-sm text-foreground">
                <span className="num">MMI {report.mmi}</span> {report.place}
              </li>
            ))}
          </ul>
        ) : event.feltText ? (
          <p className="text-sm text-foreground">{event.feltText}</p>
        ) : (
          <p className="text-sm text-muted">Belum ada laporan dirasakan untuk gempa ini.</p>
        )}
      </Section>

      {event.shakemapUrl && (
        <Section title="ShakeMap" tag="Resmi BMKG">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={event.shakemapUrl}
            alt={`ShakeMap BMKG untuk gempa M${formatMagnitude(event.magnitude)} ${event.regionName}`}
            width={800}
            height={800}
            loading="lazy"
            decoding="async"
            className="aspect-square h-auto w-full rounded-sm border border-border bg-surface-2 object-contain"
          />
          <a href={event.shakemapUrl} rel="noreferrer" className="mt-2 inline-flex min-h-11 items-center text-sm text-muted underline underline-offset-4 hover:text-foreground">
            Buka gambar asli
          </a>
        </Section>
      )}

      {event.revisions.length > 0 && (
        <Section title="Riwayat perubahan parameter">
          <div className="overflow-x-auto">
            <table className="num w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-muted">
                  <th scope="col" className="py-1 pr-4 font-medium">Parameter</th>
                  <th scope="col" className="py-1 pr-4 font-medium">Sebelumnya</th>
                  <th scope="col" className="py-1 pr-4 font-medium">Menjadi</th>
                  <th scope="col" className="py-1 font-medium">Diamati</th>
                </tr>
              </thead>
              <tbody>
                {event.revisions.map((revision, index) => (
                  <tr key={`${revision.field}-${revision.observedAt}-${index}`} className="border-t border-border">
                    <td className="py-2 pr-4">{FIELD_LABELS[revision.field] ?? revision.field}</td>
                    <td className="py-2 pr-4">{revision.oldValue ?? "kosong"}</td>
                    <td className="py-2 pr-4">{revision.newValue ?? "kosong"}</td>
                    <td className="py-2">{formatEventTime(event, "dateTime", revision.observedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}

      <Section title="Sumber">
        <ul className="space-y-1 text-sm text-muted">
          <li>{BMKG_ATTRIBUTION}</li>
          <li>{MULTI_SOURCE_ATTRIBUTION}</li>
          <li>Feed: {event.feeds.length > 0 ? event.feeds.join(", ") : "tidak tercatat"}</li>
          <li className="num">Kode kejadian: {event.eventKey}</li>
          {event.lastUpdatedAt && <li>Terakhir diperbarui: {formatEventTime(event, "dateTime", event.lastUpdatedAt)}</li>}
        </ul>
        <Link
          href="/sumber"
          className="mt-2 inline-flex min-h-11 items-center text-sm font-medium text-foreground underline underline-offset-4 hover:text-signal"
        >
          Lihat status &amp; transparansi sumber data
        </Link>
      </Section>
    </article>
  );
}
