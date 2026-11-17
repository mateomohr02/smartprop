"use client";

import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { LeafletMapProps } from "./leaflet-map";

function MapPlaceholder({ label }: { label: string }) {
  return (
    <div
      role="status"
      className="sp-skeleton text-muted flex h-full w-full items-center justify-center rounded-none text-sm font-medium"
    >
      {label}
    </div>
  );
}

/** `useSyncExternalStore` sin cambios: solo distingue el render del servidor del del navegador. */
const subscribeNever = () => () => {};

/** Leaflet y su CSS son un chunk aparte: no entran al JS inicial de la pagina (Core Web Vitals). */
const LeafletMap = lazy(() => import("./leaflet-map"));

/**
 * Mapa con carga diferida. Reserva su alto antes de cargar (sin salto de layout) y recien descarga Leaflet cuando
 * el contenedor esta por entrar a la pantalla, y solo despues de cargar la pagina (`eager` lo hace de inmediato: el visitante ya pidio la vista
 * de mapa). Sin `IntersectionObserver` se carga de una vez.
 */
export function LazyMap({
  eager = false,
  className,
  ...props
}: LeafletMapProps & { eager?: boolean; className?: string }) {
  const host = useRef<HTMLDivElement>(null);
  // Leaflet usa `window`: nunca se monta en el servidor (ni siquiera con `eager`), solo despues de hidratar.
  const hydrated = useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false,
  );
  const [visible, setReady] = useState(false);
  const ready = visible || (eager && hydrated);

  useEffect(() => {
    if (ready) return;
    const element = host.current;
    if (!element || typeof IntersectionObserver === "undefined") {
      setReady(true);
      return;
    }
    let observer: IntersectionObserver | undefined;
    let idleHandle: number | undefined;
    // El visor no se arma hasta que la pagina termino de cargar y el navegador esta ocioso: asi Leaflet, aunque el
    // mapa quede cerca de la pantalla, no compite con el JavaScript y el CSS criticos del primer dibujo (LCP).
    const watch = () => {
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            setReady(true);
            observer?.disconnect();
          }
        },
        { rootMargin: "300px" },
      );
      observer.observe(element);
    };
    const whenIdle = () => {
      if (typeof window.requestIdleCallback === "function") {
        idleHandle = window.requestIdleCallback(watch, { timeout: 1500 });
      } else {
        idleHandle = window.setTimeout(watch, 300);
      }
    };
    if (document.readyState === "complete") whenIdle();
    else window.addEventListener("load", whenIdle, { once: true });
    return () => {
      window.removeEventListener("load", whenIdle);
      if (idleHandle !== undefined) {
        if (typeof window.cancelIdleCallback === "function") window.cancelIdleCallback(idleHandle);
        window.clearTimeout(idleHandle);
      }
      observer?.disconnect();
    };
  }, [ready]);

  return (
    <div ref={host} className={className}>
      {ready ? (
        <Suspense fallback={<MapPlaceholder label={props.labels.loading} />}>
          <LeafletMap {...props} />
        </Suspense>
      ) : (
        <MapPlaceholder label={props.labels.loading} />
      )}
    </div>
  );
}
