import { z } from "zod";
import { apiSuccessSchema } from "../http/api-response.schema.js";
import { PublicSitePreviewDtoSchema, PublicSitePreviewResponseSchema } from "./site-versions.js";

/**
 * Sesión de vista previa guardada por la API (M9-05). El borrador NO vive en la memoria de una instancia del
 * sitio (en Vercel hay varias): el canje del token (`POST /public/site/preview`, un solo uso por `jti`) crea una
 * SESIÓN en la API y el sitio la consulta con `GET /public/site/preview/:sessionId` mientras viva.
 *
 * Ambas rutas son del sitio (firma HMAC): el tenant sale de la FIRMA, nunca del path ni del body. Una sesión
 * expirada, inexistente o de OTRO tenant responde el MISMO 404 (no revela cuál). Consultarla NO consume el
 * `jti` ni la renueva. El `sessionId` es una credencial de corta vida: no se loguea ni va en `AuditLog`.
 */

/** Vida de la sesión desde el canje (propuesta del orquestador): 15 minutos, sin renovación. */
export const PREVIEW_SESSION_TTL_SECONDS = 900;
/** Tope de sesiones vivas por tenant (propuesta). Al llegar, la API descarta las vencidas y luego la más vieja. */
export const PREVIEW_SESSIONS_MAX_PER_TENANT = 20;

/**
 * `sessionId`: opaco y aleatorio, de al menos 256 bits. Se genera con 32 bytes de CSPRNG en base64url sin
 * relleno (43 caracteres); se admite hasta 64 por si el backend usa hex (64 caracteres = 256 bits). Solo
 * `[A-Za-z0-9_-]`: sin `.`, `/`, `%` ni `=`, así no puede ser un path traversal ni salir del segmento de la ruta.
 */
export const PREVIEW_SESSION_ID_MIN_LENGTH = 43;
export const PREVIEW_SESSION_ID_MAX_LENGTH = 64;
export const PREVIEW_SESSION_ID_REGEX = /^[A-Za-z0-9_-]{43,64}$/;

export const PreviewSessionIdSchema = z
  .string("La sesión es obligatoria")
  .regex(PREVIEW_SESSION_ID_REGEX, "La sesión no es válida");
export type PreviewSessionId = z.infer<typeof PreviewSessionIdSchema>;

const UtcInstantSchema = z.iso.datetime("La fecha no es válida (UTC)");

/** Params de `GET /public/site/preview/:sessionId`. */
export const PreviewSessionParamSchema = z.strictObject({ sessionId: PreviewSessionIdSchema });
export type PreviewSessionParam = z.infer<typeof PreviewSessionParamSchema>;

/**
 * Respuesta del canje (`POST /public/site/preview`). EXPAND: es el DTO del borrador de siempre
 * (`PublicSitePreviewDto`, con `preview: true`) MÁS `sessionId` y `sessionExpiresAt`. Un sitio viejo que solo lee
 * el borrador sigue funcionando (ignora los campos nuevos); el sitio nuevo guarda `sessionId` en su cookie de
 * draft mode y vuelve a pedir el borrador con la ruta de sesión.
 */
export const ExchangeSitePreviewDtoSchema = PublicSitePreviewDtoSchema.extend({
  sessionId: PreviewSessionIdSchema,
  sessionExpiresAt: UtcInstantSchema,
});
export type ExchangeSitePreviewDto = z.infer<typeof ExchangeSitePreviewDtoSchema>;
export const ExchangeSitePreviewResponseSchema = apiSuccessSchema(ExchangeSitePreviewDtoSchema);
export type ExchangeSitePreviewResponse = z.infer<typeof ExchangeSitePreviewResponseSchema>;

/**
 * `GET /public/site/preview/:sessionId`: el MISMO DTO del borrador (sin `sessionId`, la sesión ya se conoce).
 * Mientras la sesión vive. Vencida, inexistente o de otro tenant: 404 `NOT_FOUND` idéntico
 * (`PublicNotFoundResponseSchema`). Cabeceras: `PREVIEW_CACHE_CONTROL` y `PREVIEW_ROBOTS_TAG`.
 */
export const PreviewSessionResponseSchema = PublicSitePreviewResponseSchema;
export type PreviewSessionResponse = z.infer<typeof PreviewSessionResponseSchema>;

/* ---------------------------------------------------------------------------------------------------------
 * Helpers puros (reloj inyectable): la API los usa para fijar y chequear el vencimiento.
 * ------------------------------------------------------------------------------------------------------- */

/** Vencimiento de una sesión creada en `createdAt`. */
export function previewSessionExpiresAt(
  createdAt: Date,
  ttlSeconds: number = PREVIEW_SESSION_TTL_SECONDS,
): Date {
  return new Date(createdAt.getTime() + ttlSeconds * 1000);
}

export interface PreviewSessionRef {
  tenantId: string;
  expiresAt: Date;
}

/** `true` mientras `now` sea ANTERIOR al vencimiento (en el instante exacto ya está vencida). */
export function isPreviewSessionAlive(
  session: Pick<PreviewSessionRef, "expiresAt">,
  now: Date,
): boolean {
  return now.getTime() < session.expiresAt.getTime();
}

/** Segundos que le quedan (0 si venció): para `Cache-Control`/cookie del sitio. */
export function previewSessionRemainingSeconds(
  session: Pick<PreviewSessionRef, "expiresAt">,
  now: Date,
): number {
  return Math.max(0, Math.ceil((session.expiresAt.getTime() - now.getTime()) / 1000));
}

export type PreviewSessionAccess = { ok: true } | { ok: false; status: 404 };

/**
 * ¿Puede el sitio del tenant firmante leer esta sesión? Inexistente (`null`), vencida o de otro tenant dan el
 * MISMO resultado (404): quien consulta no distingue el motivo. No consume nada ni extiende la vida.
 */
export function checkPreviewSessionAccess(
  session: PreviewSessionRef | null,
  ctx: { tenantId: string; now: Date },
): PreviewSessionAccess {
  if (
    session === null ||
    session.tenantId.toLowerCase() !== ctx.tenantId.toLowerCase() ||
    !isPreviewSessionAlive(session, ctx.now)
  ) {
    return { ok: false, status: 404 };
  }
  return { ok: true };
}

/**
 * Antes de crear una sesión nueva: ids a descartar de las sesiones del tenant. Primero las vencidas y, si aun
 * así no hay lugar para UNA más (`max - 1` vivas como mucho), las más viejas. Salida estable y sin repetidos.
 */
export function previewSessionsToEvict(
  sessions: readonly { id: string; expiresAt: Date }[],
  now: Date,
  max: number = PREVIEW_SESSIONS_MAX_PER_TENANT,
): string[] {
  const expired = sessions.filter((s) => !isPreviewSessionAlive(s, now));
  const alive = sessions
    .filter((s) => isPreviewSessionAlive(s, now))
    .sort((a, b) => a.expiresAt.getTime() - b.expiresAt.getTime() || a.id.localeCompare(b.id));
  const overflow = Math.max(0, alive.length - (max - 1));
  return [...expired.map((s) => s.id).sort(), ...alive.slice(0, overflow).map((s) => s.id)];
}
