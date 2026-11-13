import type { ListingStatus } from "../../enums/listing-status.enum.js";
import {
  pickPublicTranslation,
  type Locale,
  type SiteLocalesLike,
  type TranslationRef,
} from "../locale.js";

export type PublicListingAccess = "ok" | "not_found" | "gone";

/**
 * Qué responde `GET /public/listings/:locale/:slug` (D1.3, D15, FUN-05). Función pura: la API la usa con las
 * filas ya leídas del tenant (RLS) y las pruebas la usan como especificación.
 *
 *  - `published` con traducción pública en ese idioma  -> `ok` (200).
 *  - `closed` con traducción pública en ese idioma      -> `gone` (410; no se reabre: D15 punto 2).
 *  - `paused`, `draft`, sin traducción pública en ese idioma, idioma no habilitado -> `not_found` (404).
 * Una publicación cerrada de la que no se mostraba el idioma pedido da 404: ese slug nunca fue público.
 */
export function resolvePublicListingAccess<T extends TranslationRef>(
  status: ListingStatus,
  translations: readonly T[],
  locale: Locale,
  locales: SiteLocalesLike,
): { access: PublicListingAccess; translation: T | null } {
  const translation = pickPublicTranslation(translations, locale, locales);
  if (translation === null) return { access: "not_found", translation: null };
  if (status === "published") return { access: "ok", translation };
  if (status === "closed") return { access: "gone", translation: null };
  return { access: "not_found", translation: null };
}
