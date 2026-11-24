import localFont from "next/font/local";

/**
 * Fuentes propias de la variante `editorial` (D44), autoalojadas con `next/font/local` (licencia OFL 1.1, textos en
 * `fonts/`; sin pedidos a terceros, la CSP no los permite).
 *
 *  - Newsreader (titulares): subconjunto latin-1 (es, pt, en), instanciada con `opsz=40` y `wght` 300-400 (35 KB; la variable
 *    completa pesa 132 KB). Cubre es, pt y en.
 *  - Hanken Grotesk (lectura): subconjunto latin-1, eje `wght` 400-600 (18 KB).
 *
 * `preload: false` y `display: "optional"` (BUG-M4-05-1, LCP mobile). Con `swap` las dos fuentes se pedian antes del primer
 * pintado, con prioridad alta y a la vez que la foto de portada: en Lighthouse mobile (4G simulada) competian por el ancho
 * de banda con el elemento LCP, y su cambio de fuente movia el titular y el precio (CLS 0,082 en la ficha). Con `optional`
 * el navegador las baja con prioridad baja y solo las usa si llegan en los primeros ~100 ms: si no, esa vista queda con la
 * fuente de respaldo (metricas ajustadas: sin salto) y las proximas vistas ya la tienen en cache. Precargarlas
 * (`preload: true`) se midio y empeora el LCP (la portada compite con 54 KB de fuentes).
 */
const serif = localFont({
  src: [{ path: "./fonts/newsreader-display-latin.woff2", weight: "300 400", style: "normal" }],
  variable: "--font-ed-serif",
  display: "optional",
  preload: false,
  adjustFontFallback: "Times New Roman",
  fallback: ["Georgia", "ui-serif", "serif"],
});

const sans = localFont({
  src: [{ path: "./fonts/hanken-grotesk-latin.woff2", weight: "400 600", style: "normal" }],
  variable: "--font-ed-sans",
  display: "optional",
  preload: false,
  adjustFontFallback: "Arial",
  fallback: ["ui-sans-serif", "system-ui", "sans-serif"],
});

/** `className` del `<html>` con `--font-ed-serif` y `--font-ed-sans` (las usa `styles.css`). */
export const editorialFontClassName = `${serif.variable} ${sans.variable}`;
