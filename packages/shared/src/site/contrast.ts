/**
 * Contraste de color según WCAG 2.x (D18 punto 9, NF-05): funciones puras, sin dependencias.
 * `#RRGGBB` es el único formato de color del tema: es lo que se inyecta como variable CSS, y al ser un valor
 * cerrado no admite inyección de CSS.
 */

export const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;

/** Mínimo AA para texto normal (WCAG 1.4.3). El tema usa este umbral para TODO par de texto sobre fondo. */
export const AA_NORMAL_TEXT = 4.5;

/** Componentes 0-255 de un `#RRGGBB`; `null` si no es un color válido. */
export function parseHexColor(hex: string): [number, number, number] | null {
  if (!HEX_COLOR_REGEX.test(hex)) return null;
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

function channel(value: number): number {
  const s = value / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/** Luminancia relativa (0 negro, 1 blanco). Lanza si el color no es `#RRGGBB`. */
export function relativeLuminance(hex: string): number {
  const rgb = parseHexColor(hex);
  if (!rgb) throw new RangeError(`Color inválido: ${hex}`);
  return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
}

/** Relación de contraste entre dos colores, de 1 (iguales) a 21 (negro sobre blanco). Sin redondear. */
export function contrastRatio(foreground: string, background: string): number {
  const a = relativeLuminance(foreground);
  const b = relativeLuminance(background);
  const [light, dark] = a >= b ? [a, b] : [b, a];
  return (light + 0.05) / (dark + 0.05);
}

/** `true` si el par cumple el mínimo. La comparación es exacta: 4,499 no es 4,5. */
export function meetsContrast(
  foreground: string,
  background: string,
  minimum: number = AA_NORMAL_TEXT,
): boolean {
  return contrastRatio(foreground, background) >= minimum;
}

/**
 * Sugiere el texto (`#FFFFFF` o `#000000`) con mejor contraste sobre un fondo: ayuda al editor del backoffice
 * a proponer `onPrimary` / `onSecondary`. Blanco o negro siempre alcanzan al menos 4,58:1 sobre algún lado.
 */
export function suggestTextColor(background: string): "#FFFFFF" | "#000000" {
  return contrastRatio("#FFFFFF", background) >= contrastRatio("#000000", background)
    ? "#FFFFFF"
    : "#000000";
}
