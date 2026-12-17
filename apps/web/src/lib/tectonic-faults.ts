export type TectonicFeatureKind = "subduction" | "fault";

export interface TectonicFault {
  id: string;
  name: string;
  kind: TectonicFeatureKind;
  description: string;
  /** Polyline vertices in [latitude, longitude] order for Leaflet. */
  coordinates: readonly (readonly [number, number])[];
}

/** Simplified Ring of Fire subduction trenches & active faults (< 3 KB, orientation only). */
export const TECTONIC_FAULTS: readonly TectonicFault[] = [
  {
    id: "sunda-megathrust",
    name: "Megathrust Sunda",
    kind: "subduction",
    description: "Zona subduksi Indo-Australia di bawah Eurasia sepanjang Sumatra hingga Sumba.",
    coordinates: [
      [6.2, 92.8], [4.2, 94.0], [1.8, 95.8], [-0.6, 97.6],
      [-3.1, 99.6], [-5.5, 101.9], [-7.4, 104.6], [-8.7, 107.6],
      [-9.6, 110.8], [-10.1, 114.2], [-10.4, 117.6], [-10.5, 120.8],
    ],
  },
  {
    id: "banda-arc",
    name: "Busur Banda",
    kind: "subduction",
    description: "Zona subduksi melengkung selatan Timor, Tanimbar, hingga Palung Seram.",
    coordinates: [
      [-10.5, 121.0], [-10.2, 124.0], [-9.1, 127.4], [-7.7, 130.6],
      [-5.8, 132.5], [-4.1, 132.4], [-3.1, 130.4], [-2.9, 128.0],
    ],
  },
  {
    id: "sumatran-fault",
    name: "Sesar Besar Sumatra (Semangko)",
    kind: "fault",
    description: "Sesar geser aktif memanjang dari Aceh hingga Selat Sunda di Bukit Barisan.",
    coordinates: [
      [5.5, 95.4], [3.8, 97.4], [1.9, 98.9], [0.1, 100.1],
      [-1.7, 101.4], [-3.5, 102.6], [-5.2, 104.2], [-6.0, 105.4],
    ],
  },
  {
    id: "palu-koro-fault",
    name: "Sesar Palu-Koro",
    kind: "fault",
    description: "Sesar geser aktif utama di Sulawesi Tengah dari Teluk Palu ke Teluk Bone.",
    coordinates: [
      [0.4, 119.7], [-0.9, 119.9], [-1.9, 120.2], [-2.8, 120.8], [-3.6, 121.5],
    ],
  },
  {
    id: "north-sulawesi-trench",
    name: "Palung Sulawesi Utara",
    kind: "subduction",
    description: "Zona subduksi Laut Sulawesi ke selatan di bawah Lengan Utara Sulawesi.",
    coordinates: [
      [1.2, 119.6], [1.6, 121.4], [1.8, 123.3], [2.1, 125.0],
    ],
  },
  {
    id: "molucca-collision",
    name: "Zona Tumbukan Laut Maluku",
    kind: "subduction",
    description: "Subduksi ganda antara Busur Sangihe dan Busur Halmahera di Laut Maluku.",
    coordinates: [
      [4.5, 126.2], [2.8, 126.4], [1.1, 126.3], [-0.6, 126.2], [-1.8, 126.4],
    ],
  },
  {
    id: "new-guinea-trench",
    name: "Palung Papua",
    kind: "subduction",
    description: "Zona subduksi Lempeng Pasifik di utara Kepala Burung hingga Jayapura.",
    coordinates: [
      [0.6, 131.6], [0.2, 133.9], [-0.4, 136.4], [-1.2, 138.9], [-2.1, 141.2],
    ],
  },
];
