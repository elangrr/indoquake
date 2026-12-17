export const JOULES_PER_TON_TNT = 4.184e9;

export interface SeismicEnergyEstimate {
  joules: number;
  tntTons: number;
  label: string;
}

function formatIdNumber(value: number, maxFractionDigits: number): string {
  const fixed = value.toFixed(maxFractionDigits);
  const [intPart, fracPart] = fixed.split(".");
  const groupedInt = (intPart ?? "0").replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  if (!fracPart || maxFractionDigits === 0) return groupedInt;
  const trimmedFrac = fracPart.replace(/0+$/, "");
  return trimmedFrac === "" ? groupedInt : `${groupedInt},${trimmedFrac}`;
}

function formatTntLabel(tntTons: number): string {
  if (!Number.isFinite(tntTons) || tntTons <= 0) return "~0 kg TNT";
  if (tntTons < 1e-6) return "< 1 g TNT";
  if (tntTons < 1e-3) {
    const grams = tntTons * 1e6;
    return `~${formatIdNumber(grams, grams < 10 ? 1 : 0)} g TNT`;
  }
  if (tntTons < 1) {
    const kg = tntTons * 1_000;
    return `~${formatIdNumber(kg, kg < 10 ? 1 : 0)} kg TNT`;
  }
  if (tntTons < 1_000) {
    return `~${formatIdNumber(tntTons, tntTons < 10 ? 1 : 0)} ton TNT`;
  }
  if (tntTons < 1_000_000) {
    const kt = tntTons / 1_000;
    return `~${formatIdNumber(kt, kt < 10 ? 1 : 0)} kiloton TNT`;
  }
  if (tntTons < 1_000_000_000) {
    const mt = tntTons / 1_000_000;
    return `~${formatIdNumber(mt, mt < 10 ? 1 : 0)} megaton TNT`;
  }
  const gt = tntTons / 1_000_000_000;
  return `~${formatIdNumber(gt, gt < 10 ? 1 : 0)} gigaton TNT`;
}

/**
 * Estimates radiated seismic energy from magnitude using the Gutenberg–Richter relation:
 * log10(E_joules) = 1.5 * M + 4.8.
 */
export function estimateSeismicEnergy(magnitude: number): SeismicEnergyEstimate {
  const safeMag = Number.isFinite(magnitude)
    ? Math.min(10, Math.max(-2, magnitude))
    : 0;
  const joules = 10 ** (1.5 * safeMag + 4.8);
  const tntTons = joules / JOULES_PER_TON_TNT;
  return {
    joules,
    tntTons,
    label: formatTntLabel(tntTons),
  };
}

export type DepthZone = "dangkal" | "menengah" | "dalam";

export interface DepthZoneInfo {
  zone: DepthZone;
  label: string;
  description: string;
}

/**
 * Classifies hypocentral depth according to BMKG/seismological depth zones:
 * - Dangkal: < 60 km
 * - Menengah: 60–300 km
 * - Dalam: > 300 km
 */
export function classifyDepthZone(depthKm: number): DepthZoneInfo {
  const depth = Number.isFinite(depthKm) ? Math.max(0, depthKm) : 0;
  if (depth < 60) {
    return {
      zone: "dangkal",
      label: "Dangkal",
      description:
        "Hiposenter dangkal (< 60 km); energi guncangan umumnya lebih kuat terasa di permukaan.",
    };
  }
  if (depth <= 300) {
    return {
      zone: "menengah",
      label: "Menengah",
      description:
        "Hiposenter menengah (60–300 km), lazim terjadi pada zona subduksi lempeng.",
    };
  }
  return {
    zone: "dalam",
    label: "Dalam",
    description:
      "Hiposenter dalam (> 300 km) pada zona Benioff; guncangan permukaan umumnya teredam namun terasa di area luas.",
  };
}
