"use client";

import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useEffect, useRef } from "react";
import type { Messages } from "@/i18n/messages";
import type { MapPoint } from "@/modules/property/lib/view";

/**
 * Mapa Leaflet (D17). Solo se importa por `LazyMap` (`next/dynamic` con `ssr: false`): Leaflet usa `window`.
 *
 * Privacidad de la ubicacion (D9): un punto `approximate` SOLO se dibuja como circulo del radio que dio la API
 * (el centro ya viene desplazado); nunca como pin ni con una coordenada exacta. Un pin (`exact`) solo aparece con
 * `showExactLocation`. Todo texto de popups se arma con `textContent` (los titulos son contenido del tenant).
 */
export type MapLabels = Pick<
  Messages["map"],
  "label" | "loading" | "zoomIn" | "zoomOut" | "viewProperty"
>;

export interface LeafletMapProps {
  points: readonly MapPoint[];
  /** Plantilla de teselas (`MAP_TILES_ORIGIN` + ruta). */
  tileUrl: string;
  /** Atribucion del proveedor, en texto plano. */
  attribution: string;
  /** `true` = un solo punto (detalle): se centra y se hace zoom a el. */
  single?: boolean;
  /** Textos ya traducidos (el navegador no carga `next-intl`). */
  labels: MapLabels;
}

function popupContent(point: MapPoint, viewLabel: string): HTMLElement {
  const root = document.createElement("div");
  const title = document.createElement("p");
  title.className = "sp-map-popup-title";
  title.textContent = point.title;
  const price = document.createElement("p");
  price.textContent = point.priceLabel;
  const link = document.createElement("a");
  link.href = point.href;
  link.textContent = viewLabel;
  link.className = "sp-map-popup-link";
  root.append(title, price, link);
  return root;
}

export default function LeafletMap({
  points,
  tileUrl,
  attribution,
  single = false,
  labels,
}: LeafletMapProps) {
  const { zoomIn, zoomOut, viewProperty } = labels;
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const map = L.map(element, {
      zoomControl: false,
      attributionControl: false,
      scrollWheelZoom: false,
    });
    L.control.zoom({ zoomInTitle: zoomIn, zoomOutTitle: zoomOut }).addTo(map);
    L.tileLayer(tileUrl, { maxZoom: 19 }).addTo(map);

    const bounds = L.latLngBounds([]);
    for (const point of points) {
      const center = L.latLng(point.lat, point.lng);
      if (point.precision === "approximate" && point.radiusMeters !== null) {
        const circle = L.circle(center, {
          radius: point.radiusMeters,
          className: "sp-map-circle",
        }).addTo(map);
        circle.bindPopup(popupContent(point, viewProperty));
        bounds.extend(center.toBounds(point.radiusMeters * 2));
      } else {
        const marker = L.marker(center, {
          icon: L.divIcon({ className: "sp-map-pin", html: "<span></span>", iconSize: [28, 28] }),
          title: point.title,
          alt: point.title,
          keyboard: true,
        }).addTo(map);
        marker.bindPopup(popupContent(point, viewProperty));
        bounds.extend(center);
      }
    }
    if (bounds.isValid()) {
      map.fitBounds(single ? bounds.pad(0.6) : bounds.pad(0.1), { maxZoom: single ? 16 : 15 });
    } else {
      map.setView([-34.6, -64.0], 4);
    }
    return () => {
      map.remove();
    };
  }, [points, tileUrl, single, zoomIn, zoomOut, viewProperty]);

  return (
    <div className="relative h-full w-full">
      <div ref={container} className="h-full w-full" role="region" aria-label={labels.label} />
      <p className="bg-background/90 text-foreground pointer-events-none absolute right-0 bottom-0 z-[500] px-2 py-0.5 text-xs">
        {attribution}
      </p>
    </div>
  );
}
