import type { ExchangeSitePreviewDto, PublicSitePreviewDto } from "@smartprop/shared/admin";
import { makePublicSite } from "@/test-utils/site-dto";

/** Token con la FORMA del contrato (`<claims>.<firma>`); no es un token real (ficticio). */
export const TOKEN = `${"A".repeat(40)}.${"B".repeat(43)}`;

/** `sessionId` con la forma del contrato (43 caracteres base64url); ficticio. */
export const SESSION_ID = "S".repeat(43);

/** Borrador valido para pruebas: el DTO publico mas `preview: true`. */
export function makeDraft(brandName = "Borrador Ejemplo"): PublicSitePreviewDto {
  return { ...makePublicSite({ brand: { name: brandName } }), preview: true };
}

/** Respuesta del canje: el borrador mas la sesion que guarda la API. */
export function makeExchange(
  sessionId = SESSION_ID,
  sessionExpiresAt = new Date(Date.now() + 900_000).toISOString(),
): ExchangeSitePreviewDto {
  return { ...makeDraft(), sessionId, sessionExpiresAt };
}
