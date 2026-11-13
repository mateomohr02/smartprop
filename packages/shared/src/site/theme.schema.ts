import { z } from "zod";
import { AA_NORMAL_TEXT, HEX_COLOR_REGEX, contrastRatio } from "./contrast.js";

/**
 * Tema del sitio por variables CSS (D1, D8: "variables CSS con el tema del tenant, inyectadas en `:root`").
 * Todo valor es de un conjunto cerrado (colores `#RRGGBB`, fuentes y radios enumerados): se puede inyectar
 * en un `<style>` sin escapar y no admite CSS arbitrario.
 */

const hexColor = (label: string) =>
  z
    .string(`${label}: el color es obligatorio`)
    .regex(HEX_COLOR_REGEX, `${label}: el color debe tener el formato #RRGGBB`);

export const THEME_COLOR_KEYS = [
  "primary",
  "onPrimary",
  "secondary",
  "onSecondary",
  "background",
  "foreground",
  "surface",
] as const;
export type ThemeColorKey = (typeof THEME_COLOR_KEYS)[number];

/** Nombre que ve quien edita el tema (mensajes de error del contraste). */
export const THEME_COLOR_LABELS: Readonly<Record<ThemeColorKey, string>> = {
  primary: "Primario",
  onPrimary: "Texto sobre primario",
  secondary: "Secundario",
  onSecondary: "Texto sobre secundario",
  background: "Fondo",
  foreground: "Texto",
  surface: "Fondo de secciones",
};

/**
 * Pares texto/fondo que el sitio realmente combina y que deben cumplir AA (4,5:1). Es el contrato entre el
 * validador y los componentes: un componente nuevo que combine otro par lo agrega acá.
 *  - `foreground` sobre `background` y `surface`: el texto corrido.
 *  - `onPrimary` / `onSecondary`: texto de botones y chips rellenos.
 *  - `primary` sobre `background` y `surface`: enlaces y títulos con el color de marca.
 * `secondary` NO se usa como texto: es un color de relleno (acentos), por eso no figura como primer
 * elemento de ningún par.
 */
export const THEME_CONTRAST_PAIRS: ReadonlyArray<{
  foreground: ThemeColorKey;
  background: ThemeColorKey;
}> = [
  { foreground: "foreground", background: "background" },
  { foreground: "foreground", background: "surface" },
  { foreground: "onPrimary", background: "primary" },
  { foreground: "onSecondary", background: "secondary" },
  { foreground: "primary", background: "background" },
  { foreground: "primary", background: "surface" },
];

export type ThemeColors = Record<ThemeColorKey, string>;

export interface ContrastResult {
  foreground: ThemeColorKey;
  background: ThemeColorKey;
  ratio: number;
  required: number;
  ok: boolean;
}

/** Evalúa todos los pares del tema. Función pura: la usan el esquema, el editor del backoffice y las pruebas. */
export function checkThemeContrast(colors: ThemeColors): ContrastResult[] {
  return THEME_CONTRAST_PAIRS.map(({ foreground, background }) => {
    const ratio = contrastRatio(colors[foreground], colors[background]);
    return { foreground, background, ratio, required: AA_NORMAL_TEXT, ok: ratio >= AA_NORMAL_TEXT };
  });
}

/** Relación en formato es-AR, truncada (nunca se muestra "4,5" cuando en realidad es 4,49). */
function formatRatio(ratio: number): string {
  return (Math.floor(ratio * 10) / 10).toFixed(1).replace(".", ",");
}

export const ThemeColorsSchema = z
  .object({
    primary: hexColor("Primario"),
    onPrimary: hexColor("Texto sobre primario"),
    secondary: hexColor("Secundario"),
    onSecondary: hexColor("Texto sobre secundario"),
    background: hexColor("Fondo"),
    foreground: hexColor("Texto"),
    surface: hexColor("Fondo de secciones"),
  })
  .superRefine((colors, ctx) => {
    // Las reglas de objeto corren aunque un campo haya fallado: sin un hex válido no hay contraste que medir.
    if (!THEME_COLOR_KEYS.every((key) => HEX_COLOR_REGEX.test(colors[key]))) return;
    for (const result of checkThemeContrast(colors)) {
      if (result.ok) continue;
      ctx.addIssue({
        code: "custom",
        path: [result.foreground],
        message: `El contraste entre «${THEME_COLOR_LABELS[result.foreground]}» y «${THEME_COLOR_LABELS[result.background]}» es ${formatRatio(result.ratio)}:1; el mínimo AA es 4,5:1`,
      });
    }
  });

/**
 * Fuentes disponibles: lista cerrada porque `next/font` necesita cada fuente declarada en el build (no se
 * pueden cargar nombres arbitrarios en runtime). `system` no descarga nada. Ampliar la lista = decisión de
 * diseño (peso de la home, D8).
 */
export const THEME_FONTS = [
  "system",
  "inter",
  "montserrat",
  "poppins",
  "lora",
  "playfair-display",
] as const;
export const ThemeFontSchema = z.enum(THEME_FONTS, "La tipografía no es válida");
export type ThemeFont = z.infer<typeof ThemeFontSchema>;

export const THEME_RADII = ["none", "sm", "md", "lg"] as const;
export const ThemeRadiusSchema = z.enum(THEME_RADII, "El radio de los bordes no es válido");
export type ThemeRadius = z.infer<typeof ThemeRadiusSchema>;

export const ThemeSchema = z.object({
  colors: ThemeColorsSchema,
  fontHeading: ThemeFontSchema.default("system"),
  fontBody: ThemeFontSchema.default("system"),
  radius: ThemeRadiusSchema.default("md"),
});
export type Theme = z.infer<typeof ThemeSchema>;

/** Nombres de las variables CSS (los que usa el `tailwind.config` del sitio). Una sola definición. */
export const THEME_CSS_VARIABLES = {
  primary: "--color-primary",
  onPrimary: "--color-on-primary",
  secondary: "--color-secondary",
  onSecondary: "--color-on-secondary",
  background: "--color-background",
  foreground: "--color-foreground",
  surface: "--color-surface",
  radius: "--radius",
} as const satisfies Record<ThemeColorKey | "radius", `--${string}`>;

const RADIUS_VALUES: Readonly<Record<ThemeRadius, string>> = {
  none: "0",
  sm: "0.25rem",
  md: "0.5rem",
  lg: "1rem",
};

/**
 * Variables CSS del tema para inyectar en `:root`. Los valores salen de un conjunto cerrado (hex validado
 * y radios enumerados). Las fuentes no son variables acá: el sitio mapea la clave a su `next/font`.
 */
export function themeToCssVariables(theme: Theme): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const key of THEME_COLOR_KEYS) {
    vars[THEME_CSS_VARIABLES[key]] = theme.colors[key].toUpperCase();
  }
  vars[THEME_CSS_VARIABLES.radius] = RADIUS_VALUES[theme.radius];
  return vars;
}
