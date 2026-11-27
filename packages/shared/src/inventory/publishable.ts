import { z } from "zod";
import {
  DEFAULT_LISTING_LOCALE,
  ListingLocaleSchema,
  TranslationStatusSchema,
  type ListingLocale,
} from "../enums/listing-locale.enum.js";
import { MediaTypeSchema } from "../enums/media-type.enum.js";
import { MAX_AMOUNT, TITLE_MIN_TO_PUBLISH } from "./limits.js";

/**
 * Validación de "Publicar" (L02: draft → published, "valida campos obligatorios"). Función pura: la API la
 * ejecuta antes de la transición y responde 422 `PUBLISH_VALIDATION_FAILED` con la lista; el panel la usa
 * como checklist. Las entradas son estructurales: sirven tanto con filas de la base como con los DTOs.
 */

export const PUBLISH_ERROR_CODES = [
  "PROPERTY_TYPE_REQUIRED",
  "ADDRESS_REQUIRED",
  "LOCALITY_REQUIRED",
  "LICENSE_REQUIRED",
  "PRICE_REQUIRED",
  "PRICE_INVALID",
  "IMAGE_REQUIRED",
  "COVER_ALT_REQUIRED",
  "TITLE_REQUIRED",
  "TITLE_TOO_SHORT",
  /** @deprecated D46: la descripción es opcional; `validatePublishable` ya no lo emite (se conserva: expand/contract). */
  "DESCRIPTION_REQUIRED",
  /** @deprecated D46: la descripción es opcional; `validatePublishable` ya no lo emite (se conserva: expand/contract). */
  "DESCRIPTION_TOO_SHORT",
  "TRANSLATION_INCOMPLETE",
] as const;
export const PublishErrorCodeSchema = z.enum(PUBLISH_ERROR_CODES);
export type PublishErrorCode = z.infer<typeof PublishErrorCodeSchema>;

/** Un dato que falta o es inválido para publicar. `field` usa notación con puntos. */
export const PublishErrorSchema = z.object({
  field: z.string(),
  code: PublishErrorCodeSchema,
  message: z.string(),
});
export type PublishError = z.infer<typeof PublishErrorSchema>;

const text = z.string().nullish();

export const PublishablePropertySchema = z.object({
  propertyTypeId: text,
  localityId: text,
  address: text,
});
export type PublishableProperty = z.infer<typeof PublishablePropertySchema>;

export const PublishableListingSchema = z.object({
  priceAmount: z.number().nullish(),
  translations: z.array(
    z.object({
      locale: ListingLocaleSchema,
      title: text,
      description: text,
      status: TranslationStatusSchema.optional(),
    }),
  ),
});
export type PublishableListing = z.infer<typeof PublishableListingSchema>;

export const PublishableMediaSchema = z.object({
  type: MediaTypeSchema,
  position: z.number(),
  altByLocale: z.partialRecord(ListingLocaleSchema, z.string()).nullish(),
});
export type PublishableMedia = z.infer<typeof PublishableMediaSchema>;

/**
 * Datos del tenant. `defaultLocale` es el idioma que debe estar completo (hoy siempre `es`; cuando exista
 * `TenantSite` en M4 saldrá de ahí).
 */
export const PublishableTenantSchema = z.object({
  brokerLicense: text,
  defaultLocale: ListingLocaleSchema.optional(),
});
export type PublishableTenant = z.infer<typeof PublishableTenantSchema>;

/**
 * D46: descripción que se muestra/declara de una publicación (ficha, tarjetas, meta description, Open Graph,
 * JSON-LD). Devuelve la descripción recortada si no está vacía; si no, el título (recortado). Si tampoco hay
 * título devuelve `""`. Función pura, la usan el sitio y la API.
 */
export function listingDescriptionOrTitle(translation: {
  title?: string | null | undefined;
  description?: string | null | undefined;
}): string {
  const description = (translation.description ?? "").trim();
  if (description !== "") return description;
  return (translation.title ?? "").trim();
}

const blank = (v: string | null | undefined): boolean =>
  v === null || v === undefined || v.trim() === "";

/**
 * Portada: la primera imagen por `position`. Los planos y videos no son portada.
 * Devuelve `undefined` si no hay imágenes.
 */
export function getCoverMedia<T extends { type: string; position: number }>(
  media: readonly T[],
): T | undefined {
  let cover: T | undefined;
  for (const item of media) {
    if (item.type !== "image") continue;
    if (cover === undefined || item.position < cover.position) cover = item;
  }
  return cover;
}

export function validatePublishable(
  listing: PublishableListing,
  property: PublishableProperty,
  media: readonly PublishableMedia[],
  tenant: PublishableTenant,
): PublishError[] {
  const errors: PublishError[] = [];
  const add = (field: string, code: PublishErrorCode, message: string) =>
    errors.push({ field, code, message });
  const locale: ListingLocale = tenant.defaultLocale ?? DEFAULT_LISTING_LOCALE;

  if (blank(tenant.brokerLicense)) {
    add(
      "tenant.brokerLicense",
      "LICENSE_REQUIRED",
      "Cargá la matrícula de la inmobiliaria para poder publicar",
    );
  }

  if (blank(property.propertyTypeId)) {
    add("property.propertyTypeId", "PROPERTY_TYPE_REQUIRED", "Elegí el tipo de inmueble");
  }
  if (blank(property.address)) {
    add("property.address", "ADDRESS_REQUIRED", "La dirección es obligatoria");
  }
  if (blank(property.localityId)) {
    add("property.localityId", "LOCALITY_REQUIRED", "Elegí la localidad del catálogo");
  }

  const price = listing.priceAmount;
  if (price === null || price === undefined) {
    add("listing.priceAmount", "PRICE_REQUIRED", "El precio es obligatorio aunque no se muestre");
  } else if (!Number.isInteger(price) || price <= 0 || price > MAX_AMOUNT) {
    add("listing.priceAmount", "PRICE_INVALID", "El precio debe ser un número entero mayor que 0");
  }

  const main = listing.translations.find((t) => t.locale === locale);
  const titleField = `listing.translations.${locale}.title`;
  if (main === undefined || blank(main.title)) {
    add(titleField, "TITLE_REQUIRED", "El título es obligatorio");
  } else if ((main.title ?? "").trim().length < TITLE_MIN_TO_PUBLISH) {
    add(
      titleField,
      "TITLE_TOO_SHORT",
      `El título debe tener al menos ${TITLE_MIN_TO_PUBLISH} caracteres`,
    );
  }
  // D46: la descripción es opcional para publicar; si falta, el sitio muestra el título (ver
  // `listingDescriptionOrTitle`). El tope de DESCRIPTION_MAX lo valida el schema del borrador.

  // Una traducción aprobada en otro idioma aparece en el sitio: no puede estar a medias (D1.4).
  for (const t of listing.translations) {
    if (t.locale === locale || t.status !== "approved") continue;
    if (blank(t.title)) {
      add(
        `listing.translations.${t.locale}`,
        "TRANSLATION_INCOMPLETE",
        `La traducción aprobada (${t.locale}) necesita título`,
      );
    }
  }

  const cover = getCoverMedia(media);
  if (cover === undefined) {
    add("media", "IMAGE_REQUIRED", "Cargá al menos una foto; la primera será la portada");
  } else if (blank(cover.altByLocale?.[locale])) {
    add(
      `media.cover.altByLocale.${locale}`,
      "COVER_ALT_REQUIRED",
      "La foto de portada necesita texto alternativo",
    );
  }

  return errors;
}
