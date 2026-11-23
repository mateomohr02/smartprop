"use client";

import dynamic from "next/dynamic";
import type { LeafletPropertyMapProps } from "./leaflet-property-map";

function Placeholder() {
  return (
    <div
      role="status"
      className="flex h-full w-full items-center justify-center bg-surface text-sm font-medium text-muted-foreground"
    >
      Cargando mapa…
    </div>
  );
}

/** Leaflet y su CSS son un chunk aparte (sin SSR): no entran al JS inicial de la ficha. */
const LeafletPropertyMap = dynamic(() => import("./leaflet-property-map"), {
  ssr: false,
  loading: () => <Placeholder />,
});

export function LazyPropertyMap(props: LeafletPropertyMapProps) {
  return <LeafletPropertyMap {...props} />;
}
