"use client";

import { useEffect } from "react";
import { whenIdle } from "../lib/idle";
import type { BeaconEvent } from "@smartprop/shared/metrics";
import type { BeaconPage } from "../lib/runtime";

/**
 * Activa el beacon de metricas de ESTA pagina (D3, L05). Cada pagina lo monta con su tipo, idioma y, en el
 * detalle, su publicacion. Solo se monta en produccion (`enabled` lo decide el servidor al renderizar): fuera de
 * produccion no hay ni este componente. El codigo del beacon (`runtime.ts`) es un chunk aparte que se descarga
 * despues de la carga y con el navegador ocioso; si no baja, la pagina no se entera.
 */
export function MetricsBeacon({ pageType, locale, listingId, postId }: BeaconPage) {
  useEffect(() => {
    let stop: (() => void) | undefined;
    let cancelled = false;
    const cancelIdle = whenIdle(() => {
      import("../lib/runtime")
        .then((runtime) => {
          if (!cancelled) stop = runtime.startBeacon({ pageType, locale, listingId, postId });
        })
        .catch(() => undefined);
    });
    return () => {
      cancelled = true;
      cancelIdle();
      stop?.();
    };
  }, [pageType, locale, listingId, postId]);
  return null;
}

/**
 * Informa la busqueda del listado (filtros como slugs, precios en unidad minima, cantidad de resultados: sin
 * texto libre). El servidor arma `event` con los datos ya validados del listado; el navegador solo lo manda.
 */
export function SearchBeacon({ event }: { event: Record<string, unknown> }) {
  const key = JSON.stringify(event);
  useEffect(() => {
    let cancelled = false;
    const cancelIdle = whenIdle(() => {
      import("../lib/runtime")
        .then((runtime) => {
          if (!cancelled) runtime.reportSearch(JSON.parse(key) as unknown);
        })
        .catch(() => undefined);
    });
    return () => {
      cancelled = true;
      cancelIdle();
    };
  }, [key]);
  return null;
}

/**
 * D34: informa las publicaciones que muestra ESTA pagina de resultados. El servidor arma `event` (solo ids) y el
 * efecto depende de su contenido: se manda una vez al montar la pagina y no en cada re-render. En desarrollo,
 * React StrictMode monta dos veces: la primera se cancela antes de que el navegador este ocioso.
 */
export function SearchImpressionBeacon({ event }: { event: BeaconEvent }) {
  const key = JSON.stringify(event);
  useEffect(() => {
    let cancelled = false;
    const cancelIdle = whenIdle(() => {
      import("../lib/runtime")
        .then((runtime) => {
          if (!cancelled) runtime.reportImpression(JSON.parse(key) as BeaconEvent);
        })
        .catch(() => undefined);
    });
    return () => {
      cancelled = true;
      cancelIdle();
    };
  }, [key]);
  return null;
}
