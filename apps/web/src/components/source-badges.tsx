import type { AgencyId, EarthquakeEvent } from "@indoquake/shared";

const AGENCY_ORDER: readonly AgencyId[] = ["BMKG", "InaTEWS", "GFZ", "USGS", "EMSC"];

const FEED_TO_AGENCY: Record<string, AgencyId> = {
  autogempa: "BMKG",
  gempaterkini: "BMKG",
  gempadirasakan: "BMKG",
  bmkg: "BMKG",
  inatews: "InaTEWS",
  usgs: "USGS",
  gfz: "GFZ",
  emsc: "EMSC",
};

export const AGENCY_META: Record<
  AgencyId,
  { label: string; fullName: string; badgeClass: string; compactClass: string }
> = {
  BMKG: {
    label: "BMKG",
    fullName: "BMKG TEWS (otoritas resmi Indonesia)",
    badgeClass: "border-ok/50 bg-surface text-ok",
    compactClass: "text-ok font-medium",
  },
  InaTEWS: {
    label: "InaTEWS",
    fullName: "BMKG InaTEWS (real-time resmi Indonesia)",
    badgeClass: "border-signal/50 bg-surface text-signal",
    compactClass: "text-signal font-medium",
  },
  GFZ: {
    label: "GFZ",
    fullName: "GFZ GEOFON (konfirmasi internasional)",
    badgeClass: "border-warn/50 bg-surface text-warn",
    compactClass: "text-warn",
  },
  USGS: {
    label: "USGS",
    fullName: "USGS ComCat (konfirmasi internasional)",
    badgeClass: "border-[var(--wave-p)]/50 bg-surface text-[var(--wave-p)]",
    compactClass: "text-[var(--wave-p)]",
  },
  EMSC: {
    label: "EMSC",
    fullName: "EMSC/CSEM (konfirmasi internasional)",
    badgeClass: "border-border bg-surface text-muted",
    compactClass: "text-muted",
  },
};

function normalizeAgency(raw: string): AgencyId | null {
  const key = raw.trim().toLowerCase();
  return FEED_TO_AGENCY[key] ?? null;
}

type EventSourceFields = Pick<EarthquakeEvent, "source" | "agencies" | "feeds" | "sourceCount">;

/** Resolves deduplicated agencies in authority order, gracefully handling legacy single-source rows. */
export function resolveEventAgencies(event: Pick<EarthquakeEvent, "source" | "agencies" | "feeds">): AgencyId[] {
  const found = new Set<AgencyId>();
  if (Array.isArray(event.agencies)) {
    for (const agency of event.agencies) {
      const normalized = normalizeAgency(agency);
      if (normalized) found.add(normalized);
    }
  }
  if (found.size === 0 && Array.isArray(event.feeds)) {
    for (const feed of event.feeds) {
      const normalized = normalizeAgency(feed);
      if (normalized) found.add(normalized);
    }
  }
  if (found.size === 0 && event.source) {
    const normalized = normalizeAgency(event.source);
    if (normalized) found.add(normalized);
  }
  if (found.size === 0) found.add("BMKG");
  return AGENCY_ORDER.filter((agency) => found.has(agency));
}

/** Number of distinct confirming agencies/sources for an earthquake event. */
export function resolveSourceCount(event: EventSourceFields): number {
  const resolved = resolveEventAgencies(event).length;
  return Math.max(event.sourceCount ?? 0, resolved);
}

/** Plain text agency list for tooltips and accessible labels (e.g. "BMKG · USGS · EMSC"). */
export function formatAgencyList(event: Pick<EarthquakeEvent, "source" | "agencies" | "feeds">): string {
  return resolveEventAgencies(event).join(" · ");
}

interface SourceBadgesProps {
  event: EventSourceFields;
  variant?: "compact" | "inline" | "full";
  showConsensus?: boolean;
}

/**
 * Compact agency verification indicators (BMKG, InaTEWS, GFZ, USGS, EMSC).
 * Uses phrasing elements only (<span>) so it can safely render inside list row buttons.
 */
export function SourceBadges({
  event,
  variant = "inline",
  showConsensus = false,
}: SourceBadgesProps) {
  const agencies = resolveEventAgencies(event);
  const count = resolveSourceCount(event);

  if (variant === "compact") {
    return (
      <span
        className="num inline-flex flex-wrap items-center gap-1 text-xs"
        aria-label={`Sumber: ${agencies.join(", ")}`}
      >
        {agencies.map((agency, index) => (
          <span key={agency} className="inline-flex items-center gap-1">
            {index > 0 && (
              <span aria-hidden="true" className="text-muted">
                ·
              </span>
            )}
            <span className={AGENCY_META[agency].compactClass} title={AGENCY_META[agency].fullName}>
              {AGENCY_META[agency].label}
            </span>
          </span>
        ))}
      </span>
    );
  }

  return (
    <span
      className="inline-flex flex-wrap items-center gap-1.5"
      aria-label={
        count >= 2
          ? `Terkonfirmasi ${count} lembaga: ${agencies.join(", ")}`
          : `Sumber: ${agencies.join(", ")}`
      }
    >
      {agencies.map((agency) => (
        <span
          key={agency}
          title={AGENCY_META[agency].fullName}
          className={`num inline-flex items-center rounded-sm border px-1.5 py-0.5 text-xs leading-tight font-medium ${AGENCY_META[agency].badgeClass}`}
        >
          {variant === "full" ? AGENCY_META[agency].fullName : AGENCY_META[agency].label}
        </span>
      ))}
      {showConsensus && count >= 2 && (
        <span className="inline-flex items-center gap-1 rounded-sm border border-ok/50 bg-surface-2 px-1.5 py-0.5 text-xs leading-tight font-medium text-ok">
          <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-ok" />
          Terkonfirmasi {count} lembaga
        </span>
      )}
    </span>
  );
}
