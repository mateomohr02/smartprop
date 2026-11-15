import "server-only";
import {
  ExchangeSitePreviewRequestSchema,
  PublicSitePreviewDtoSchema,
  type PublicSitePreviewDto,
} from "@smartprop/shared/admin";
import { apiFetch } from "./client";

/**
 * Canje del token de vista previa (L07): `POST /public/site/preview` con la firma HMAC del sitio, que fija el tenant.
 * El token viaja SOLO en el cuerpo firmado hacia la API propia: no se escribe en la URL de la API, en un log ni en un
 * error. La API responde el borrador (`preview: true`); un token invalido, vencido, de otro tenant o ya usado es 401
 * (`ApiUnauthorizedError`) sin decir cual. Sin cache: cada canje es unico (un solo uso) y la respuesta es privada.
 */
export async function exchangePreviewToken(token: string): Promise<PublicSitePreviewDto> {
  const body = ExchangeSitePreviewRequestSchema.parse({ token });
  return apiFetch("/public/site/preview", {
    method: "POST",
    body,
    schema: PublicSitePreviewDtoSchema,
  });
}
