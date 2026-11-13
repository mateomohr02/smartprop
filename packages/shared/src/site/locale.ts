import { z } from "zod";
import {
  DEFAULT_LISTING_LOCALE,
  LISTING_LOCALES,
  ListingLocaleSchema,
  type ListingLocale,
} from "../enums/listing-locale.enum.js";
import { hasFeature, type FeatureSet } from "./features.js";

/**
 * Idiomas del sitio (D1.4). Es el MISMO enum que el de las traducciones de una publicación
 * (`ListingLocale`, definido una sola vez en `enums`): acá solo se le da el nombre que usa el sitio.
 */
export const LOCALES = LISTING_LOCALES;
export const LocaleSchema = ListingLocaleSchema;
export type Locale = ListingLocale;
export const DEFAULT_LOCALE: Locale = DEFAULT_LISTING_LOCALE;

/** Etiqueta `hreflang` de cada idioma (D1.4: `es-AR`, `pt-BR`, `x-default`). */
export const LOCALE_HREFLANG: Readonly<Record<Locale, string>> = {
  es: "es-AR",
  pt: "pt-BR",
  en: "en",
};
export const HREFLANG_X_DEFAULT = "x-default";

/** Idiomas que habilita un tenant: el principal (sin prefijo en la URL) y los secundarios (con prefijo). */
export const SiteLocalesSchema = z
  .object({
    default: LocaleSchema,
    enabled: z
      .array(LocaleSchema)
      .min(1, "Habilitá al menos un idioma")
      .max(LOCALES.length, "Hay demasiados idiomas"),
  })
  .superRefine((value, ctx) => {
    if (new Set(value.enabled).size !== value.enabled.length) {
      ctx.addIssue({ code: "custom", path: ["enabled"], message: "Hay idiomas repetidos" });
    }
    if (!value.enabled.includes(value.default)) {
      ctx.addIssue({
        code: "custom",
        path: ["default"],
        message: "El idioma principal tiene que estar entre los idiomas habilitados",
      });
    }
  });
export type SiteLocales = z.infer<typeof SiteLocalesSchema>;
/** Forma de solo lectura de SiteLocales: la aceptan las funciones puras (también con constantes s const). */
export interface SiteLocalesLike {
  readonly default: Locale;
  readonly enabled: readonly Locale[];
}

/** Idiomas efectivos: sin la feature `i18n` solo se sirve el idioma principal (un downgrade oculta, no borra: D1.1). */
export function effectiveLocales(locales: SiteLocalesLike, features: FeatureSet): SiteLocales {
  return hasFeature(features, "i18n")
    ? { default: locales.default, enabled: [...locales.enabled] }
    : { default: locales.default, enabled: [locales.default] };
}

/**
 * Locale de respaldo: lo que llegue (segmento de la URL, parámetro) si es un idioma habilitado; si no,
 * el idioma principal del tenant. Nunca lanza.
 */
export function resolveLocale(candidate: unknown, locales: SiteLocalesLike): Locale {
  const parsed = LocaleSchema.safeParse(candidate);
  return parsed.success && locales.enabled.includes(parsed.data) ? parsed.data : locales.default;
}

/** Texto por idioma tal como lo guarda `TenantSite` (los idiomas sin cargar no figuran). */
export type LocalizedTextValue = Partial<Record<Locale, string>>;

function nonBlank(value: string | undefined): value is string {
  return value !== undefined && value.trim() !== "";
}

/**
 * Texto de la interfaz o del contenido del sitio en un idioma, con respaldo: el idioma pedido, si no el
 * principal, si no `null`. Vale para textos de `TenantSite` y para el texto alternativo de los medios.
 */
export function resolveLocalizedText(
  text: LocalizedTextValue | null | undefined,
  locale: Locale,
  defaultLocale: Locale,
): string | null {
  if (!text) return null;
  const own = text[locale];
  if (nonBlank(own)) return own;
  const fallback = text[defaultLocale];
  return nonBlank(fallback) ? fallback : null;
}

/** Traducción de una publicación en la forma mínima que necesitan las reglas de idioma. */
export interface TranslationRef {
  locale: Locale;
  status: "draft" | "approved";
  title?: string | null;
  slug?: string | null;
}

/**
 * "Sin traducción aprobada no se publica" (D1.4, FUN-07). En el idioma principal la traducción es la
 * fuente de la publicación (se exige completa para publicar, `validatePublishable`) y no pasa por
 * aprobación; en cualquier otro idioma solo se muestra la `approved`. Una traducción con título o slug
 * en blanco (si vienen) tampoco es pública. No hay traducción automática: la aprueba una persona.
 */
export function isTranslationPublic(translation: TranslationRef, defaultLocale: Locale): boolean {
  if (translation.title !== undefined && !nonBlank(translation.title ?? undefined)) return false;
  if (translation.slug !== undefined && !nonBlank(translation.slug ?? undefined)) return false;
  return translation.locale === defaultLocale || translation.status === "approved";
}

/** Traducciones que el sitio puede mostrar: públicas Y en un idioma habilitado. */
export function publicTranslations<T extends TranslationRef>(
  translations: readonly T[],
  locales: SiteLocalesLike,
): T[] {
  return translations.filter(
    (t) => locales.enabled.includes(t.locale) && isTranslationPublic(t, locales.default),
  );
}

/**
 * La traducción de la publicación en EXACTAMENTE ese idioma, o `null` (la API responde 404). No hay
 * respaldo a otro idioma: una publicación sin traducción aprobada no figura en ese idioma.
 */
export function pickPublicTranslation<T extends TranslationRef>(
  translations: readonly T[],
  locale: Locale,
  locales: SiteLocalesLike,
): T | null {
  return publicTranslations(translations, locales).find((t) => t.locale === locale) ?? null;
}

export interface AlternateRef {
  locale: Locale;
  slug: string;
}
export interface HreflangAlternate extends AlternateRef {
  hreflang: string;
}

/**
 * Alternates de una publicación para `hreflang` (detalle y sitemap): una por idioma público, más
 * `x-default` apuntando a la versión del idioma principal (si existe). Orden estable: principal primero,
 * después `es`, `en`, `pt`.
 */
export function buildHreflangAlternates(
  alternates: readonly AlternateRef[],
  defaultLocale: Locale,
): HreflangAlternate[] {
  const order = (locale: Locale) =>
    locale === defaultLocale ? -1 : (LOCALES as readonly string[]).indexOf(locale);
  const sorted = [...alternates].sort((a, b) => order(a.locale) - order(b.locale));
  const result: HreflangAlternate[] = sorted.map((a) => ({
    ...a,
    hreflang: LOCALE_HREFLANG[a.locale],
  }));
  const main = sorted.find((a) => a.locale === defaultLocale);
  if (main) result.push({ ...main, hreflang: HREFLANG_X_DEFAULT });
  return result;
}
