import { agencyPriority, classifyTsunamiPotential } from "@indoquake/bmkg";

export interface EarthquakeSnapshot {
  eventTimeUtc: string;
  magnitude: number;
  depthKm: number;
  latitude: number;
  longitude: number;
  regionName: string;
  potentialText: string | null;
  feltText: string | null;
  shakemapUrl: string | null;
  tsunamiPotential: boolean | null;
}

export interface FieldChange {
  field: string;
  oldValue: string | null;
  newValue: string | null;
}

export interface DiffResult {
  changes: FieldChange[];
  updates: Partial<EarthquakeSnapshot>;
}

export interface AuthorityDiffOptions {
  existingSource: string;
  incomingSource: string;
  incomingFeed?: string;
}

export interface AuthorityDiffResult extends DiffResult {
  /** True when incoming authority is lower than existing authority (record feed only, never overwrite). */
  confirmOnly: boolean;
  /** Target agency label when incoming authority strictly outranks existing authority, else null. */
  sourceUpgrade: string | null;
}

const TSUNAMI_AUTHORITY_TOKENS = new Set([
  "bmkg",
  "autogempa",
  "gempaterkini",
  "gempadirasakan",
  "inatews",
]);

/**
 * Only official BMKG feeds (BMKG TEWS and BMKG InaTEWS) may set or revise Indonesian tsunami status.
 * Secondary agencies (USGS, EMSC, GFZ) must never set or overwrite tsunamiPotential / potentialText.
 */
export function isTsunamiAuthority(source: string, feed?: string): boolean {
  const normalizedSource = source.trim().toLowerCase();
  if (TSUNAMI_AUTHORITY_TOKENS.has(normalizedSource)) return true;
  if (feed && TSUNAMI_AUTHORITY_TOKENS.has(feed.trim().toLowerCase())) return true;
  return false;
}

/** Strips tsunami fields from secondary-agency snapshots as a defense-in-depth safety guard. */
export function sanitizeSnapshotForSource(
  snapshot: EarthquakeSnapshot,
  source: string,
  feed?: string,
): EarthquakeSnapshot {
  if (isTsunamiAuthority(source, feed)) return snapshot;
  return {
    ...snapshot,
    potentialText: null,
    tsunamiPotential: null,
  };
}

/**
 * numeric / time: newest value wins (BMKG revises origin parameters) and logs a revision.
 * sticky: first writer wins (feeds word the region differently).
 * classified: potentialText is replaced whenever the incoming text states a tsunami potential
 *   (true or false), so the text can never contradict the flag (D03); otherwise sticky.
 * overwrite: any non-null incoming value wins (lets BMKG retract a tsunami flag).
 */
type FieldPolicy = "numeric" | "time" | "overwrite" | "sticky" | "classified";

const FIELD_POLICIES: Record<keyof EarthquakeSnapshot, FieldPolicy> = {
  eventTimeUtc: "time",
  magnitude: "numeric",
  depthKm: "numeric",
  latitude: "numeric",
  longitude: "numeric",
  regionName: "sticky",
  potentialText: "classified",
  feltText: "overwrite",
  shakemapUrl: "overwrite",
  tsunamiPotential: "overwrite",
};

const NUMERIC_EPSILON = 1e-4;

function formatValue(value: number | string | boolean | null): string | null {
  if (value === null) return null;
  if (typeof value === "number") return String(Number(value.toFixed(4)));
  return String(value);
}

function isEmpty(value: unknown): boolean {
  return value === null || value === "";
}

export function diffSnapshots(
  existing: EarthquakeSnapshot,
  incoming: EarthquakeSnapshot,
): DiffResult {
  const changes: FieldChange[] = [];
  const updates: Partial<EarthquakeSnapshot> = {};
  const record = (field: keyof EarthquakeSnapshot, oldValue: string | null, newValue: string | null) => {
    changes.push({ field, oldValue, newValue });
    Object.assign(updates, { [field]: incoming[field] });
  };

  for (const field of Object.keys(FIELD_POLICIES) as (keyof EarthquakeSnapshot)[]) {
    const policy = FIELD_POLICIES[field];
    const oldValue = existing[field];
    const newValue = incoming[field];

    if (policy === "time") {
      const oldIso = new Date(oldValue as string).toISOString();
      const newIso = new Date(newValue as string).toISOString();
      if (oldIso !== newIso) record(field, oldIso, newIso);
      continue;
    }
    if (policy === "numeric") {
      if (Math.abs((oldValue as number) - (newValue as number)) > NUMERIC_EPSILON) {
        record(field, formatValue(oldValue), formatValue(newValue));
      }
      continue;
    }
    if (newValue === null || oldValue === newValue) continue;
    if (policy === "sticky" && !isEmpty(oldValue)) continue;
    if (
      policy === "classified" &&
      !isEmpty(oldValue) &&
      classifyTsunamiPotential(newValue as string) === null
    ) {
      continue;
    }
    record(field, formatValue(oldValue), formatValue(newValue));
  }

  return { changes, updates };
}

/**
 * Authority-ranked multi-source diff:
 * - Hierarchy: BMKG TEWS (40) > BMKG InaTEWS (30) > GFZ (22) > USGS (20) > EMSC (15).
 * - Incoming priority < existing priority: confirm-only (no parameter overwrites, no revisions).
 * - Incoming priority === existing priority: full `diffSnapshots` (secondary agencies sanitized).
 * - Incoming priority > existing priority: full `diffSnapshots` + upgrade `source` and non-empty
 *   `regionName` so official BMKG Indonesian naming replaces preliminary foreign descriptions.
 */
export function diffByAuthority(
  existing: EarthquakeSnapshot,
  incoming: EarthquakeSnapshot,
  options: AuthorityDiffOptions,
): AuthorityDiffResult {
  const existingPriority = agencyPriority(options.existingSource);
  const incomingPriority = Math.max(
    agencyPriority(options.incomingSource),
    options.incomingFeed ? agencyPriority(options.incomingFeed) : 0,
  );

  if (incomingPriority < existingPriority) {
    return {
      changes: [],
      updates: {},
      confirmOnly: true,
      sourceUpgrade: null,
    };
  }

  const sanitized = sanitizeSnapshotForSource(
    incoming,
    options.incomingSource,
    options.incomingFeed,
  );
  const { changes, updates } = diffSnapshots(existing, sanitized);

  let sourceUpgrade: string | null = null;
  if (incomingPriority > existingPriority) {
    if (
      !isEmpty(sanitized.regionName) &&
      sanitized.regionName !== existing.regionName &&
      updates.regionName === undefined
    ) {
      changes.push({
        field: "regionName",
        oldValue: existing.regionName,
        newValue: sanitized.regionName,
      });
      updates.regionName = sanitized.regionName;
    }
    if (options.incomingSource !== options.existingSource) {
      sourceUpgrade = options.incomingSource;
      changes.push({
        field: "source",
        oldValue: options.existingSource,
        newValue: options.incomingSource,
      });
    }
  }

  return {
    changes,
    updates,
    confirmOnly: false,
    sourceUpgrade,
  };
}
