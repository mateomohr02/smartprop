"use client";

import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import type { LeafletMapProps } from "./leaflet-map";

function MapPlaceholder() {
  const t = useTranslations("map");
  return (
    <div
      role="status"
      className="bg-surface text-foreground flex h-full w-full items-center justify-center"
    >
      {t("loading")}
    </div>
  );
}

/** Leaflet y su CSS son un chunk aparte: no entran al JS inicial de la pagina (Core Web Vitals). */
const LeafletMap = dynamic(() => import("./leaflet-map"), {
  ssr: false,
  loading: () => <MapPlaceholder />,
});

/**
 * Mapa con carga diferida. Reserva su alto antes de cargar (sin salto de layout) y recien descarga Leaflet cuando
 * el contenedor esta por entrar a la pantalla (`eager` lo hace de inmediato: el visitante ya pidio la vista de
 * mapa). Sin `IntersectionObserver` se carga de una vez.
 */
export function LazyMap({
  eager = false,
  className,
  ...props
}: LeafletMapProps & { eager?: boolean; className?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(eager);

  useEffect(() => {
    if (ready) return;
    const element = host.current;
    if (!element || typeof IntersectionObserver === "undefined") {
      setReady(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setReady(true);
          observer.disconnect();
        }
      },
      { rootMargin: "300px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [ready]);

  return (
    <div ref={host} className={className}>
      {ready ? <LeafletMap {...props} /> : <MapPlaceholder />}
    </div>
  );
}
