import { Inter, Lora, Montserrat, Playfair_Display, Poppins } from "next/font/google";
import type { Theme } from "@smartprop/shared/site";
import { usedFonts } from "./theme-css";

/**
 * Fuentes de la lista cerrada del tema (`THEME_FONTS`; `system` no descarga nada). `next/font` necesita cada
 * fuente declarada en el build con argumentos literales (por eso no se comparte un objeto de opciones), y
 * las autoaloja: el navegador no le pide nada a Google. Solo se aplica la clase de las fuentes que el tema usa.
 * `preload: false`: con `preload` Next agrega un <link rel=preload> por CADA fuente declarada (7 archivos, ~200 KB)
 * aunque el tema use una sola. Sin precarga, el navegador baja solo las que el tema usa y la fuente de respaldo
 * con metricas ajustadas (`adjustFontFallback`, por defecto) evita el salto de layout.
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

const FONT_CLASS = {
  inter: inter.variable,
  montserrat: montserrat.variable,
  poppins: poppins.variable,
  lora: lora.variable,
  "playfair-display": playfair.variable,
} as const;

/** Clases que definen las variables `--font-*` de las fuentes que el tema usa. */
export function themeFontClassName(theme: Theme): string {
  return usedFonts(theme)
    .map((font) => FONT_CLASS[font])
    .join(" ");
}
