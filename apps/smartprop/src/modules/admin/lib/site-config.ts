import {
  LOCALES,
  TenantSiteSaveSchema,
  resolveThemeColors,
  type Locale,
  type SiteLocales,
  type TenantSite,
} from "@smartprop/shared";
import { z } from "zod";

/**
 * Soporte del editor de `TenantSite` (B2). El formulario edita la configuracion completa como un objeto anidado
 * (los campos que no se muestran, como las imagenes, viajan intactos); antes de validar se limpian los textos
 * vacios para que "no cargado" sea "ausente" y se aplique el schema de `packages/shared` (la misma validacion
 * que hace la API al guardar y al publicar).
 */

/** Textos por idioma opcionales: si quedan vacios se quitan del todo (no son "Cargá el texto en al menos un idioma"). */
const OPTIONAL_LOCALIZED_KEYS: ReadonlySet<string> = new Set(["hours", "subheadline", "alt"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Quita los textos vacios (y los grupos opcionales que quedan sin nada). No toca numeros ni booleanos. */
export function cleanSiteConfig(value: unknown, key?: string): unknown {
  if (typeof value === "string") return value.trim() === "" ? undefined : value;
  if (Array.isArray(value)) return value.map((item) => cleanSiteConfig(item));
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [childKey, child] of Object.entries(value)) {
      const cleaned = cleanSiteConfig(child, childKey);
      if (cleaned !== undefined) out[childKey] = cleaned;
    }
    if (Object.keys(out).length === 0 && key !== undefined && OPTIONAL_LOCALIZED_KEYS.has(key)) {
      return undefined;
    }
    return out;
  }
  return value;
}

/** Resolver del formulario: limpia y valida con `TenantSiteSaveSchema` (D36: los 11 colores son obligatorios al guardar). */
export const SiteFormResolverSchema = z
  .custom<Record<string, unknown>>()
  .transform((value): z.input<typeof TenantSiteSaveSchema> => cleanSiteConfig(value) as never)
  .pipe(TenantSiteSaveSchema);

/** Valores iniciales del formulario: copia de la configuracion tal cual la entrega la API (el formulario la muta). */
export function toFormValues(config: TenantSite): TenantSite {
  const copy = JSON.parse(JSON.stringify(config)) as TenantSite;
  // D36: un sitio anterior no trae terciario/contraste; el formulario los muestra ya derivados del primario y el secundario.
  copy.theme.colors = resolveThemeColors(copy.theme.colors);
  return copy;
}

/** Idiomas con campo de texto: el principal primero y despues los demas habilitados, sin repetir. */
export function editableLocales(locales: unknown): Locale[] {
  const parsed = z
    .object({ default: z.enum(LOCALES), enabled: z.array(z.enum(LOCALES)) })
    .safeParse(locales);
  if (!parsed.success) return ["es"];
  const value: SiteLocales = parsed.data;
  const rest = value.enabled.filter((locale) => locale !== value.default);
  return [value.default, ...rest.filter((locale, index) => rest.indexOf(locale) === index)];
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, child]) => child !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, child]) => [key, canonical(child)]),
    );
  }
  return typeof value === "number" && Number.isNaN(value) ? null : value;
}

/** ¿Es la misma configuracion? Ignora el orden de las claves, los textos vacios y los campos sin valor. */
export function sameSiteConfig(a: unknown, b: unknown): boolean {
  return (
    JSON.stringify(canonical(cleanSiteConfig(a))) === JSON.stringify(canonical(cleanSiteConfig(b)))
  );
}
