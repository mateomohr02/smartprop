"use client";

import { useRouter } from "next/navigation";
import { startTransition, useEffect } from "react";

/** Cada cuanto se vuelven a pedir los datos mientras la pestana esta visible. */
export const LIVE_REFRESH_INTERVAL_MS = 60_000;
/** Si la pestana vuelve a estar a la vista antes de este tiempo desde el ultimo refresco, no se pide de nuevo. */
export const LIVE_REFRESH_MIN_GAP_MS = 5_000;

/**
 * Metricas en tiempo real (D3): vuelve a pedir los datos del Server Component con `router.refresh()` al volver el foco a
 * la pestana y cada ~60 s mientras esta visible. Sin dibujar nada: el refresco mantiene la pantalla actual y reemplaza los
 * datos cuando llegan (en una transicion, sin `loading.tsx` ni skeleton). Con la pestana oculta no pide nada.
 */
export function LiveRefresh({ intervalMs = LIVE_REFRESH_INTERVAL_MS }: { intervalMs?: number }) {
  const router = useRouter();

  useEffect(() => {
    let lastRefresh = Date.now();
    let timer: ReturnType<typeof setInterval> | null = null;
    const visible = (): boolean => document.visibilityState === "visible";

    const refresh = (): void => {
      lastRefresh = Date.now();
      startTransition(() => router.refresh());
    };
    const start = (): void => {
      if (timer === null) {
        timer = setInterval(() => {
          if (visible()) refresh();
        }, intervalMs);
      }
    };
    const stop = (): void => {
      if (timer !== null) clearInterval(timer);
      timer = null;
    };
    // Al volver a la pestana (o a la ventana) se pide de inmediato, salvo que el ultimo refresco sea de hace un instante.
    const onFocus = (): void => {
      if (!visible()) return;
      if (Date.now() - lastRefresh >= LIVE_REFRESH_MIN_GAP_MS) refresh();
      stop();
      start();
    };
    const onVisibility = (): void => {
      if (visible()) onFocus();
      else stop();
    };

    if (visible()) start();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onFocus);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onFocus);
    };
  }, [router, intervalMs]);

  return null;
}
