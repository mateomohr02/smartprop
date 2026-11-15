import "server-only";
import {
  ExchangeSitePreviewDtoSchema,
  ExchangeSitePreviewRequestSchema,
  PreviewSessionParamSchema,
  PublicSitePreviewDtoSchema,
  type ExchangeSitePreviewDto,
  type PublicSitePreviewDto,
} from "@smartprop/shared/admin";
import { apiFetch } from "./client";

/**
 * Canje del token de vista previa (L07): `POST /public/site/preview` con la firma HMAC del sitio, que fija el tenant.
 * El token viaja SOLO en el cuerpo firmado hacia la API propia: no se escribe en la URL de la API, en un log ni en un
 * error. La API responde el borrador (`preview: true`) mas el `sessionId` de la sesion que guarda ella; un token
 * invalido, vencido, de otro tenant o ya usado es 401 (`ApiUnauthorizedError`) sin decir cual. Sin cache.
 */
export async function exchangePreviewToken(token: string): Promise<ExchangeSitePreviewDto> {
  const body = ExchangeSitePreviewRequestSchema.parse({ token });
  return apiFetch("/public/site/preview", {
    method: "POST",
    body,
    schema: ExchangeSitePreviewDtoSchema,
    noStore: true,
  });
}

/**
 * Borrador de una sesion de vista previa: `GET /public/site/preview/:sessionId`, firmado. Sin `unstable_cache`, sin tags
 * y con `cache: "no-store"`: es privado de esa sesion y no puede llegar a una cache compartida. Sesion inexistente,
 * vencida o de otro tenant: 404 identico (`ApiNotFoundError`). El `sessionId` solo viaja en la ruta de esta llamada
 * (nunca a un log). Consultarla no la renueva ni consume nada.
 */
export async function fetchPreviewSession(sessionId: string): Promise<PublicSitePreviewDto> {
  const { sessionId: id } = PreviewSessionParamSchema.parse({ sessionId });
  return apiFetch(`/public/site/preview/${id}`, {
    schema: PublicSitePreviewDtoSchema,
    noStore: true,
  });
}

/**
 * Revoca la sesion de vista previa: `DELETE /public/site/preview/:sessionId` (204 sin cuerpo), firmado. Inexistente, ya
 * revocada, de otro tenant o con formato invalido es el mismo 404. NUNCA lanza ni devuelve el motivo: "Salir" siempre sigue
 * y limpia las cookies, haya o no respondido la API. El `sessionId` solo viaja en la ruta (no se loguea).
 */
export async function revokePreviewSession(sessionId: string): Promise<boolean> {
  try {
    const { sessionId: id } = PreviewSessionParamSchema.parse({ sessionId });
    const outcome = await apiFetch.send(`/public/site/preview/${id}`, {
      method: "DELETE",
      noStore: true,
    });
    return outcome.kind === "response" && outcome.httpStatus === 204;
  } catch {
    return false;
  }
}
