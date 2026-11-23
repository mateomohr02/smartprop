import {
  Inter,
  Lora,
  Manrope,
  Montserrat,
  Playfair_Display,
  Plus_Jakarta_Sans,
  Poppins,
} from "next/font/google";
import type { Theme } from "@smartprop/shared/site";
import { usedFonts } from "./theme-css";

/**
 * Fuentes de la lista cerrada del tema (`THEME_FONTS`; `system` no descarga nada). `next/font` necesita cada
 * fuente declarada en el build con argumentos literales (por eso no se comparte un objeto de opciones), y
 * las autoaloja: el navegador no le pide nada a Google (la CSP no permite otros origenes de fuentes). Solo se aplica
 * la clase de las fuentes que el tema usa.
 *
 * `preload: false`: con `preload` Next agrega un <link rel=preload> por CADA fuente declarada (9 archivos, ~200 KB)
 * aunque el tema use una sola, y no hay forma de limitarlo al tema del tenant (se probo cargar cada fuente con
 * `import()` solo si el tema la usa y Next emitio igual los 9 enlaces). Medido con Lighthouse mobile (mediana de 3,
 * foto de portada simulada): sin precarga el LCP de la home es ~2,3 s; precargando solo las 2 fuentes que usa el
 * tema, ~3,0 s; precargando todas, ~4,2 s (compiten con el resto por el ancho de banda). `display: optional` tampoco
 * lo baja (~2,7 s). Lo que si lo baja es usar UNA sola familia para titulos y texto (un archivo menos). La fuente de
 * respaldo con metricas ajustadas (`adjustFontFallback`, por defecto) evita el salto de layout.
 */
const inter = Inter({
  subsets: ["latin"],
  display: "swap",
  preload: false,
  variable: "--font-inter",
});
const montserrat = Montserrat({
  subsets: ["latin"],
  display: "swap",
  preload: false,
  variable: "--font-montserrat",
});
const poppins = Poppins({
  subsets: ["latin"],
  display: "swap",
  preload: false,
  weight: ["400", "600", "700"],
  variable: "--font-poppins",
});
const lora = Lora({ subsets: ["latin"], display: "swap", preload: false, variable: "--font-lora" });
const playfair = Playfair_Display({
  subsets: ["latin"],
  display: "swap",
  preload: false,
  variable: "--font-playfair-display",
});
// D36: sans modernas y profesionales (variables: un solo archivo por fuente).
const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  display: "swap",
  preload: false,
  variable: "--font-plus-jakarta-sans",
});
const manrope = Manrope({
  subsets: ["latin"],
  display: "swap",
  preload: false,
  variable: "--font-manrope",
});

const FONT_CLASS = {
  inter: inter.variable,
  montserrat: montserrat.variable,
  poppins: poppins.variable,
  lora: lora.variable,
  "playfair-display": playfair.variable,
  "plus-jakarta-sans": plusJakartaSans.variable,
  manrope: manrope.variable,
} as const;

/** Clases que definen las variables `--font-*` de las fuentes que el tema usa. */
export function themeFontClassName(theme: Theme): string {
  return usedFonts(theme)
    .map((font) => FONT_CLASS[font])
    .join(" ");
}
