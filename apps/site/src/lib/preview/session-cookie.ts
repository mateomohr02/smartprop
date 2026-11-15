import { PREVIEW_SESSION_ID_REGEX, PREVIEW_SESSION_TTL_SECONDS } from "@smartprop/shared/admin";

/** Cookie propia de la vista previa (httpOnly): lleva SOLO el `sessionId` que devolvio el canje. */
export const PREVIEW_SESSION_COOKIE = "sp_preview";

/** El identificador tiene la forma del contrato; una cookie con otra forma ni se manda a la API. */
export function isPreviewSessionId(value: string | undefined): value is string {
  return value !== undefined && PREVIEW_SESSION_ID_REGEX.test(value);
}

/**
 * Vida de la cookie: lo que le queda a la sesion de la API (nunca mas que su TTL, nunca menos de 1 s). La sesion
 * vive en la API, asi que la cookie no es mas que la referencia: si vence una, vence la otra.
 */
export function cookieMaxAgeSeconds(sessionExpiresAt: string, nowMs: number): number {
  const remaining = Math.ceil((Date.parse(sessionExpiresAt) - nowMs) / 1000);
  if (!Number.isFinite(remaining)) return PREVIEW_SESSION_TTL_SECONDS;
  return Math.min(PREVIEW_SESSION_TTL_SECONDS, Math.max(1, remaining));
}
