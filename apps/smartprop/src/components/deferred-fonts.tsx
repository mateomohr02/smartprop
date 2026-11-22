"use client";

import { useEffect } from "react";

const importFonts = () => import("./fonts.css");

/**
 * Descarga las tipografias de la marca (Inter y Plus Jakarta Sans, ~77 KB) recien cuando la pagina termino de cargar.
 *
 * Hasta entonces el texto ya se ve con la fuente de reserva de `--font-sans` / `--font-display` (`font-display: swap`
 * lo hacia igual mientras bajaba la fuente). Pedirlas en el primer render las ponia a competir, con prioridad maxima,
 * contra el CSS y el JS que hacen falta para pintar e hidratar: en un celular con red lenta eso era ~0,6 a 1 s del
 * LCP (NF-02). Sin JavaScript las fuentes no se descargan y se queda la de reserva; el contenido no cambia.
 * Si el sitio quisiera ver la fuente de marca desde el primer pintado, se vuelve a importar `@fontsource-variable/*`
 * en `app/layout.tsx` y se borra este componente (a costa de LCP; decision de diseno).
 */
export function DeferredFonts({ loadFonts = importFonts }: { loadFonts?: () => Promise<unknown> }) {
  useEffect(() => {
    const load = () => void loadFonts();
    if (document.readyState === "complete") {
      load();
      return;
    }
    window.addEventListener("load", load, { once: true });
    return () => window.removeEventListener("load", load);
  }, [loadFonts]);
  return null;
}
