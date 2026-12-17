import type { EarthquakeEvent } from "@indoquake/shared";
import { listEarthquakes } from "@/lib/queries";
import { Dashboard } from "@/components/dashboard";
import { nationalLcpPreloadTiles } from "@/components/map-poster";

export const dynamic = "force-dynamic";

export default async function Home() {
  let events: EarthquakeEvent[] = [];
  let dataError = false;

  try {
    events = await listEarthquakes({ limit: 100 });
  } catch {
    // The dashboard loads the list from the API in the browser instead.
    dataError = true;
  }

  const preloadTiles = nationalLcpPreloadTiles();

  return (
    <>
      {preloadTiles && (
        <>
          <link
            rel="preload"
            as="image"
            href={preloadTiles.mobile}
            media="(max-width: 523px)"
            fetchPriority="high"
          />
          <link
            rel="preload"
            as="image"
            href={preloadTiles.desktop}
            media="(min-width: 524px)"
            fetchPriority="high"
          />
        </>
      )}
      <Dashboard initialEvents={events} dataError={dataError} />
    </>
  );
}
