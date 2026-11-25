import localFont from "next/font/local";

/**
 * Fuentes propias de `essential` (D44), autoalojadas con `next/font/local` (licencia OFL 1.1, textos en `fonts/`; sin
 * pedidos a terceros, la CSP no los permite). Subconjunto latin-1 (es, pt, en) y solo el rango de pesos que se usa:
 *  - Schibsted Grotesk (titulos y texto), `wght` 400-700: 34 KB.
 *  - Geist Mono (solo cifras: precios, superficies, fechas, conteos), `wght` 400-700: 14 KB.
 *
 * `preload: false`: no se agregan <link rel=preload> a los sitios que no usan la variante. `display: "swap"`: la pagina se
 * pinta enseguida con el respaldo (metricas ajustadas a Arial) y la fuente propia entra cuando llega. Se midio contra
 * `optional` (Lighthouse mobile, mediana de 7 corridas, home): swap LCP 2,50 s, FCP 1,51 s, CLS 0,032 (bueno, < 0,1);
 * optional LCP 2,95 s, FCP 1,81 s, CLS 0: en un servidor local las fuentes llegan antes del primer pintado, entran en la
 * cadena critica y `optional` la alarga. Ver README.md, «Verificacion».
 */
const sans = localFont({
  src: [{ path: "./fonts/schibsted-grotesk-latin1.woff2", weight: "400 700", style: "normal" }],
  display: "swap",
  preload: false,
  variable: "--font-ess-sans",
  fallback: ["ui-sans-serif", "system-ui", "sans-serif"],
  adjustFontFallback: "Arial",
});

const mono = localFont({
  src: [{ path: "./fonts/geist-mono-latin1.woff2", weight: "400 700", style: "normal" }],
  display: "swap",
  preload: false,
  variable: "--font-ess-mono",
  fallback: ["ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
  adjustFontFallback: false,
});

/** `className` del `<html>` con `--font-ess-sans` y `--font-ess-mono` (las usa `styles.css`). */
export const essentialFontClassName = `${sans.variable} ${mono.variable}`;
