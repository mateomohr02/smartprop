"use client";

import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useEffect, useRef } from "react";

export interface LeafletPropertyMapProps {
  lat: number;
  lng: number;
  /** Plantilla de teselas (`MAP_TILES_ORIGIN` + ruta). */
  tileUrl: string;
  /** Atribucion del proveedor, en texto plano. */
  attribution: string;
  /** Textos ya traducidos. */
  label: string;
  zoomIn: string;
  zoomOut: string;
}

/**
 * Mapa Leaflet con UN marcador en la ubicacion exacta (el panel es privado del tenant). Solo se importa por
 * `LazyPropertyMap` (sin SSR: Leaflet usa `window`). El pin es un `divIcon` (sin imagenes que servir).
 */
export default function LeafletPropertyMap({
  lat,
  lng,
  tileUrl,
  attribution,
  label,
  zoomIn,
  zoomOut,
}: LeafletPropertyMapProps) {
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const map = L.map(element, {
      zoomControl: false,
      attributionControl: false,
      scrollWheelZoom: false,
      center: [lat, lng],
      zoom: 16,
    });
    L.control.zoom({ zoomInTitle: zoomIn, zoomOutTitle: zoomOut }).addTo(map);
    L.tileLayer(tileUrl, { maxZoom: 19 }).addTo(map);
    L.marker([lat, lng], {
      icon: L.divIcon({ className: "sp-map-pin", html: "<span></span>", iconSize: [28, 28] }),
      alt: label,
      keyboard: false,
    }).addTo(map);
    return () => {
      map.remove();
    };
  }, [lat, lng, tileUrl, label, zoomIn, zoomOut]);

  return (
    <div className="relative h-full w-full">
      <div ref={container} className="h-full w-full" role="region" aria-label={label} />
      <p className="pointer-events-none absolute right-0 bottom-0 z-[500] bg-background/90 px-2 py-0.5 text-xs text-foreground">
        {attribution}
      </p>
    </div>
  );
}
