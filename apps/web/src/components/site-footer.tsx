import Link from "next/link";
import {
  BMKG_ATTRIBUTION,
  GEOBOUNDARIES_ATTRIBUTION,
  MULTI_SOURCE_ATTRIBUTION,
  SAFETY_DISCLAIMER,
} from "@indoquake/shared";
import { BMKG_DATA_URL } from "@/lib/site";

export function SiteFooter() {
  return (
    <footer className="border-t border-border bg-surface">
      <div className="mx-auto max-w-screen-2xl space-y-1.5 px-4 py-4 text-xs text-muted">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 pb-1">
          <p>
            <a href={BMKG_DATA_URL} rel="noreferrer" className="underline underline-offset-2 hover:text-foreground">
              {BMKG_ATTRIBUTION}
            </a>
          </p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <Link href="/gunung-api" className="underline underline-offset-2 hover:text-foreground">
              Pantauan Gunung Api (PVMBG)
            </Link>
            <Link href="/sumber" className="underline underline-offset-2 hover:text-foreground">
              Status &amp; Sumber Data
            </Link>
          </div>
        </div>
        <p data-testid="multi-source-attribution">{MULTI_SOURCE_ATTRIBUTION}</p>
        <p data-testid="boundary-attribution">{GEOBOUNDARIES_ATTRIBUTION}</p>
        <p data-testid="safety-disclaimer" className="max-w-prose">
          {SAFETY_DISCLAIMER}
        </p>
      </div>
    </footer>
  );
}
