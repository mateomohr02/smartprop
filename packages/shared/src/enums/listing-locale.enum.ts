import { z } from "zod";

/** Idiomas del contenido de una publicación (D1.4). `es` es el idioma por defecto y el único obligatorio. */
export const LISTING_LOCALES = ["es", "en", "pt"] as const;
export const ListingLocaleSchema = z.enum(LISTING_LOCALES, "El idioma no es válido");
export type ListingLocale = z.infer<typeof ListingLocaleSchema>;

export const DEFAULT_LISTING_LOCALE: ListingLocale = "es";

/** Estado de una traducción: en el idioma secundario solo se muestra la `approved` (D1.4). */
export const TRANSLATION_STATUSES = ["draft", "approved"] as const;
export const TranslationStatusSchema = z.enum(
  TRANSLATION_STATUSES,
  "El estado de la traducción no es válido",
);
export type TranslationStatus = z.infer<typeof TranslationStatusSchema>;
