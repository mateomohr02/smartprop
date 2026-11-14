import type { Locale } from "@smartprop/shared/site";
import { LOCALE_HREFLANG } from "@smartprop/shared/site";
import type { Metadata } from "next";

/** `es-AR` -> `es_AR` (formato de `og:locale`); `en` -> `en_US`. */
export function openGraphLocale(locale: Locale): string {
  const tag = LOCALE_HREFLANG[locale];
  return tag.includes("-")
    ? tag.replace("-", "_")
    : `${tag}_${tag === "en" ? "US" : tag.toUpperCase()}`;
}

/** Cabecera `robots` de una pagina que no debe indexarse (los filtros, el aviso de propiedad no disponible). */
export const NOINDEX: Metadata["robots"] = { index: false, follow: true };
