import localFont from "next/font/local";

/**
 * Fuentes propias de `essential` (D44), autoalojadas (sin pedidos a terceros) y con licencia libre (OFL 1.1, los
 * textos de licencia estan en `fonts/`):
 *  - Schibsted Grotesk: grotesca de texto y titulos; archivo variable 400-800, subset latin.
 *  - Geist Mono: solo para cifras (precios, superficies, ambientes, conteos); variable 100-900, subset latin.
 * `preload: false`: no se agregan <link rel=preload> a los sitios que no usan la variante; el respaldo con
 * metricas ajustadas evita el salto de layout al llegar la fuente.
 */
const sans = localFont({
  src: [{ path: "./fonts/schibsted-grotesk.woff2", weight: "400 800", style: "normal" }],
  display: "swap",
  preload: false,
  variable: "--font-ess-sans",
  fallback: ["ui-sans-serif", "system-ui", "sans-serif"],
  adjustFontFallback: "Arial",
});

const mono = localFont({
  src: [{ path: "./fonts/geist-mono.woff2", weight: "100 900", style: "normal" }],
  display: "swap",
  preload: false,
  variable: "--font-ess-mono",
  fallback: ["ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
  adjustFontFallback: false,
});

export const essentialFontClassName = `${sans.variable} ${mono.variable}`;
