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
 * aunque el tema use una sola, y no hay forma de limitarlo al tema del tenant: se probo cargar cada fuente con
 * `import()` solo si el tema la usa y Next emitio igual los 9 enlaces. Medido con Lighthouse mobile, precargar todo
 * subio el LCP de la home de ~2,3 s a ~4,4 s (compite con la foto de portada por el ancho de banda). Sin precarga el
 * navegador baja solo las fuentes que el tema usa y la fuente de respaldo con metricas ajustadas
 * (`adjustFontFallback`, por defecto) evita el salto de layout.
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
