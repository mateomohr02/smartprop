import { z } from "zod";
import {
  AA_NORMAL_TEXT,
  HEX_COLOR_REGEX,
  contrastRatio,
  parseHexColor,
  suggestTextColor,
} from "./contrast.js";

/**
 * Tema del sitio por variables CSS (D1, D8: "variables CSS con el tema del tenant, inyectadas en `:root`").
 * Todo valor es de un conjunto cerrado (colores `#RRGGBB`, fuentes y radios enumerados): se puede inyectar
 * en un `<style>` sin escapar y no admite CSS arbitrario.
 *
 * D36: el tema suma `tertiary` y `contrast` (cada uno con su texto encima). Expand/contract (D4): al LEER son
 * opcionales y se derivan (`resolveThemeColors`); al GUARDAR (`ThemeSaveSchema`) son obligatorios.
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
  "tertiary",
  "onTertiary",
  "contrast",
  "onContrast",
] as const;
export type ThemeColorKey = (typeof THEME_COLOR_KEYS)[number];

/** Los cuatro colores de D36: opcionales al leer, obligatorios al guardar. */
export const THEME_EXTENDED_COLOR_KEYS = [
  "tertiary",
  "onTertiary",
  "contrast",
  "onContrast",
] as const satisfies readonly ThemeColorKey[];
export type ThemeExtendedColorKey = (typeof THEME_EXTENDED_COLOR_KEYS)[number];

/** Nombre que ve quien edita el tema (mensajes de error del contraste). */
export const THEME_COLOR_LABELS: Readonly<Record<ThemeColorKey, string>> = {
  primary: "Primario",
  onPrimary: "Texto sobre primario",
  secondary: "Secundario",
  onSecondary: "Texto sobre secundario",
  background: "Fondo",
  foreground: "Texto",
  surface: "Fondo de secciones",
  tertiary: "Terciario",
  onTertiary: "Texto sobre terciario",
  contrast: "Contraste",
  onContrast: "Texto sobre contraste",
};

/**
 * Pares texto/fondo que el sitio realmente combina y que deben cumplir AA (4,5:1). Es el contrato entre el
 * validador y los componentes: un componente nuevo que combine otro par lo agrega acá.
 *  - `foreground` sobre `background` y `surface`: el texto corrido.
 *  - `onPrimary` / `onSecondary` / `onTertiary` / `onContrast`: texto de botones, chips y bandas rellenas.
 *  - `primary` sobre `background` y `surface`: enlaces y títulos con el color de marca.
 * `secondary`, `tertiary` y `contrast` NO se usan como texto: son colores de relleno, por eso no figuran como
 * primer elemento de ningún par.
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
  { foreground: "onTertiary", background: "tertiary" },
  { foreground: "onContrast", background: "contrast" },
];

/** Los once colores resueltos (lo que usa el sitio). */
export type ThemeColors = Record<ThemeColorKey, string>;

/** Colores tal como pueden llegar al leer: los cuatro de D36 pueden faltar. */
export type ThemeColorsInput = Omit<ThemeColors, ThemeExtendedColorKey> & {
  [K in ThemeExtendedColorKey]?: string | undefined;
};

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

function toHex(channels: readonly number[]): string {
  const hex = channels
    .map((c) =>
      Math.max(0, Math.min(255, Math.round(c)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("");
  return `#${hex.toUpperCase()}`;
}

/** Mezcla `a` y `b` (`weightB` de 0 a 1 es la parte de `b`). Ambos son `#RRGGBB` válidos. */
function mixHex(a: string, b: string, weightB: number): string {
  const ra = parseHexColor(a);
  const rb = parseHexColor(b);
  if (!ra || !rb) throw new RangeError(`Color inválido: ${a} / ${b}`);
  return toHex(ra.map((c, i) => c * (1 - weightB) + (rb[i] ?? 0) * weightB));
}

/**
 * D36, expand/contract: completa un tema guardado antes de D36. Función pura y determinista; los pares nuevos
 * cumplen AA por construcción (el texto se elige con `suggestTextColor`, que siempre alcanza al menos 4,58:1).
 *  - `tertiary` = mitad primario, mitad secundario.
 *  - `contrast` = el primario oscurecido (65% hacia negro): un fondo oscuro para pies y bandas.
 *  - `onTertiary` / `onContrast` = blanco o negro, el de mejor contraste sobre su fondo.
 * Un color que ya viene se respeta tal cual (se valida aparte). Supone `#RRGGBB` válido en los siete de base.
 */
export function resolveThemeColors(input: ThemeColorsInput): ThemeColors {
  const tertiary = input.tertiary ?? mixHex(input.primary, input.secondary, 0.5);
  const contrast = input.contrast ?? mixHex(input.primary, "#000000", 0.65);
  return {
    primary: input.primary,
    onPrimary: input.onPrimary,
    secondary: input.secondary,
    onSecondary: input.onSecondary,
    background: input.background,
    foreground: input.foreground,
    surface: input.surface,
    tertiary,
    onTertiary: input.onTertiary ?? suggestTextColor(tertiary),
    contrast,
    onContrast: input.onContrast ?? suggestTextColor(contrast),
  };
}

const baseColorShape = {
  primary: hexColor("Primario"),
  onPrimary: hexColor("Texto sobre primario"),
  secondary: hexColor("Secundario"),
  onSecondary: hexColor("Texto sobre secundario"),
  background: hexColor("Fondo"),
  foreground: hexColor("Texto"),
  surface: hexColor("Fondo de secciones"),
};
const BASE_KEYS = Object.keys(baseColorShape) as Array<keyof typeof baseColorShape>;

function checkAllPairs(colors: ThemeColors, ctx: z.RefinementCtx): void {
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
}

/**
 * Colores del tema AL LEER (config guardada, DTO público): los cuatro de D36 son opcionales y, si faltan, se
 * derivan (`resolveThemeColors`); la SALIDA siempre trae los once. Los que sí vienen se validan con AA igual
 * que los demás.
 */
export const ThemeColorsSchema = z
  .object({
    ...baseColorShape,
    tertiary: hexColor("Terciario").optional(),
    onTertiary: hexColor("Texto sobre terciario").optional(),
    contrast: hexColor("Contraste").optional(),
    onContrast: hexColor("Texto sobre contraste").optional(),
  })
  .superRefine((colors, ctx) => {
    const allValid =
      BASE_KEYS.every((k) => HEX_COLOR_REGEX.test(colors[k])) &&
      THEME_EXTENDED_COLOR_KEYS.every((k) => {
        const value = colors[k];
        return value === undefined || HEX_COLOR_REGEX.test(value);
      });
    if (!allValid) return;
    checkAllPairs(resolveThemeColors(colors), ctx);
  })
  .transform((colors): ThemeColors => resolveThemeColors(colors));

/**
 * Colores del tema AL GUARDAR desde el panel o el onboarding (D36): los once son obligatorios y todos los
 * pares cumplen AA.
 */
export const ThemeColorsSaveSchema = z
  .object({
    ...baseColorShape,
    tertiary: hexColor("Terciario"),
    onTertiary: hexColor("Texto sobre terciario"),
    contrast: hexColor("Contraste"),
    onContrast: hexColor("Texto sobre contraste"),
  })
  .superRefine(checkAllPairs);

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
  // D36: sans modernas y profesionales (autoalojadas con `next/font`).
  "plus-jakarta-sans",
  "manrope",
] as const;
export const ThemeFontSchema = z.enum(THEME_FONTS, "La tipografía no es válida");
export type ThemeFont = z.infer<typeof ThemeFontSchema>;

export const THEME_RADII = ["none", "sm", "md", "lg"] as const;
export const ThemeRadiusSchema = z.enum(THEME_RADII, "El radio de los bordes no es válido");
export type ThemeRadius = z.infer<typeof ThemeRadiusSchema>;

const themeRest = {
  fontHeading: ThemeFontSchema.default("system"),
  fontBody: ThemeFontSchema.default("system"),
  radius: ThemeRadiusSchema.default("md"),
};

/** Tema AL LEER (config guardada, DTO público): tolera un tema sin los colores de D36 y los deriva. */
export const ThemeSchema = z.object({ colors: ThemeColorsSchema, ...themeRest });
export type Theme = z.infer<typeof ThemeSchema>;

/** Tema AL GUARDAR (panel, onboarding): exige los once colores. La salida es del mismo tipo que `Theme`. */
export const ThemeSaveSchema = z.object({ colors: ThemeColorsSaveSchema, ...themeRest });

/** Nombres de las variables CSS (los que usa el `tailwind.config` del sitio). Una sola definición. */
export const THEME_CSS_VARIABLES = {
  primary: "--color-primary",
  onPrimary: "--color-on-primary",
  secondary: "--color-secondary",
  onSecondary: "--color-on-secondary",
  background: "--color-background",
  foreground: "--color-foreground",
  surface: "--color-surface",
  tertiary: "--color-tertiary",
  onTertiary: "--color-on-tertiary",
  contrast: "--color-contrast",
  onContrast: "--color-on-contrast",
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
