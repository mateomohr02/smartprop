import {
  THEME_FONTS,
  themeToCssVariables,
  type Theme,
  type ThemeFont,
} from "@smartprop/shared/site";

/**
 * CSS del tema del tenant: variables en `:root` (D1, D8). Los valores vienen de un conjunto cerrado (colores
 * `#RRGGBB`, radios y fuentes enumerados) y aun asi se vuelven a validar antes de armar el texto: nada que no
 * sea un hex o una longitud conocida llega al `<style>`, asi que no hay inyeccion de CSS aunque el DTO fallara.
 */
const SAFE_VALUE = /^(?:#[0-9A-Fa-f]{6}|0|\d+(?:\.\d+)?rem)$/;
const SAFE_NAME = /^--[a-z][a-z0-9-]*$/;

/** Nombres de las variables de fuente: Tailwind las conecta con `font-heading` y `font-body` (globals.css). */
export const FONT_VARIABLES = {
  heading: "--site-font-heading",
  body: "--site-font-body",
} as const;

/** Variable que `next/font` define para cada fuente cargada (ver `fonts.ts`). `system` no descarga nada. */
export const NEXT_FONT_VARIABLE: Readonly<Record<Exclude<ThemeFont, "system">, string>> = {
  inter: "--font-inter",
  montserrat: "--font-montserrat",
  poppins: "--font-poppins",
  lora: "--font-lora",
  "playfair-display": "--font-playfair-display",
  "plus-jakarta-sans": "--font-plus-jakarta-sans",
  manrope: "--font-manrope",
};

const SYSTEM_SANS =
  'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const SYSTEM_SERIF = 'ui-serif, Georgia, Cambria, "Times New Roman", serif';
const SERIF_FONTS: ReadonlySet<ThemeFont> = new Set(["lora", "playfair-display"]);

/** `font-family` de una fuente del tema: la de `next/font` con el respaldo del sistema. */
export function fontFamilyFor(font: ThemeFont): string {
  // Lista cerrada: una fuente desconocida nunca llega al CSS (ni como `var(undefined)` ni como texto libre).
  if (!(THEME_FONTS as readonly string[]).includes(font)) {
    throw new Error("El tema tiene una fuente que no es segura para CSS");
  }
  const fallback = SERIF_FONTS.has(font) ? SYSTEM_SERIF : SYSTEM_SANS;
  return font === "system" ? fallback : `var(${NEXT_FONT_VARIABLE[font]}), ${fallback}`;
}

/** Texto de la hoja de estilos del tema, listo para un `<style>` (sin etiquetas). */
export function buildThemeCss(theme: Theme): string {
  const declarations: string[] = [];
  for (const [name, value] of Object.entries(themeToCssVariables(theme))) {
    if (!SAFE_NAME.test(name) || !SAFE_VALUE.test(value)) {
      throw new Error("El tema tiene un valor que no es seguro para CSS");
    }
    declarations.push(`${name}:${value}`);
  }
  declarations.push(`${FONT_VARIABLES.heading}:${fontFamilyFor(theme.fontHeading)}`);
  declarations.push(`${FONT_VARIABLES.body}:${fontFamilyFor(theme.fontBody)}`);
  return `:root{${declarations.join(";")}}`;
}

/** Fuentes de `next/font` que el tema usa de verdad (para aplicar solo sus clases). */
export function usedFonts(theme: Theme): Array<Exclude<ThemeFont, "system">> {
  return [...new Set([theme.fontHeading, theme.fontBody])].filter(
    (f): f is Exclude<ThemeFont, "system"> => f !== "system",
  );
}
