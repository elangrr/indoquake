export const SITE_URL = "https://indoquake.indonode.net";

export const NAV_ITEMS = [
  { href: "/", label: "Beranda" },
  { href: "/riwayat", label: "Riwayat" },
  { href: "/statistik", label: "Statistik" },
  { href: "/provinsi", label: "Provinsi" },
  { href: "/notifikasi", label: "Notifikasi" },
] as const;

export const SECONDARY_NAV_ITEMS = [
  { href: "/gunung-api", label: "Gunung Api" },
  { href: "/sumber", label: "Sumber" },
] as const;

export const BMKG_DATA_URL = "https://data.bmkg.go.id/gempabumi/";
export const BMKG_HOME_URL = "https://www.bmkg.go.id/";
export const MAGMA_URL = "https://magma.esdm.go.id/v1/gunung-api/tingkat-aktivitas";
