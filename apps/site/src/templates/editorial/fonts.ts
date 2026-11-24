import localFont from "next/font/local";

/**
 * Fuentes propias de la variante `editorial` (D44), autoalojadas con `next/font/local` (licencia OFL 1.1, textos en
 * `fonts/`; sin pedidos a terceros, la CSP no los permite).
 *
 *  - Newsreader (titulares): subconjunto latin-1 (es, pt, en), instanciada con `opsz=40` y `wght` 300-400 (35 KB; la variable
 *    completa pesa 132 KB). Cubre es, pt y en.
 *  - Hanken Grotesk (lectura): subconjunto latin-1, eje `wght` 400-600 (18 KB).
 *
 * `preload: false` y `display: "swap"` como el resto de las fuentes del sitio (la portada es una foto: el LCP no
 * espera a las fuentes); la fuente de respaldo con metricas ajustadas evita el salto de layout.
 */
const serif = localFont({
  src: [{ path: "./fonts/newsreader-display-latin.woff2", weight: "300 400", style: "normal" }],
  variable: "--font-ed-serif",
  display: "swap",
  preload: false,
  adjustFontFallback: "Times New Roman",
  fallback: ["Georgia", "ui-serif", "serif"],
});

const sans = localFont({
  src: [{ path: "./fonts/hanken-grotesk-latin.woff2", weight: "400 600", style: "normal" }],
  variable: "--font-ed-sans",
  display: "swap",
  preload: false,
  adjustFontFallback: "Arial",
  fallback: ["ui-sans-serif", "system-ui", "sans-serif"],
});

/** `className` del `<html>` con `--font-ed-serif` y `--font-ed-sans` (las usa `styles.css`). */
export const editorialFontClassName = `${serif.variable} ${sans.variable}`;
