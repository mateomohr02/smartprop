import type { PublicSitePreviewDto } from "@smartprop/shared/admin";
import { makePublicSite } from "@/test-utils/site-dto";

/** Token con la FORMA del contrato (`<claims>.<firma>`); no es un token real (ficticio). */
export const TOKEN = `${"A".repeat(40)}.${"B".repeat(43)}`;

/** Borrador valido para pruebas: el DTO publico mas `preview: true`. */
export function makeDraft(brandName = "Borrador Ejemplo"): PublicSitePreviewDto {
  return { ...makePublicSite({ brand: { name: brandName } }), preview: true };
}
