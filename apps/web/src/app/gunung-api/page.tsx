import type { Metadata } from "next";
import { PageHeading } from "@/components/page-heading";
import { VolcanoView } from "@/components/volcano-view";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Pantauan gunung api",
  description:
    "Status tingkat aktivitas gunung api Indonesia dari PVMBG dan MAGMA Indonesia (Kementerian ESDM), beserta informasi gempa terdekat.",
};

export default function GunungApiPage() {
  return (
    <div className="mx-auto w-full max-w-screen-xl">
      <PageHeading title="Pantauan gunung api" />
      <VolcanoView />
    </div>
  );
}
