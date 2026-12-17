import type { Metadata } from "next";
import { PageHeading } from "@/components/page-heading";
import { SourcesView } from "@/components/sources-view";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Status sumber data",
  description:
    "Status langsung, latensi, dan metode penggabungan data gempa multi-lembaga (BMKG TEWS, InaTEWS, USGS, GFZ, EMSC) serta PVMBG MAGMA Indonesia.",
};

export default function SumberPage() {
  return (
    <div className="mx-auto w-full max-w-screen-xl">
      <PageHeading title="Status sumber data" />
      <SourcesView />
    </div>
  );
}
