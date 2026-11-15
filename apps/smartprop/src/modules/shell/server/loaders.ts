import "server-only";
import { PanelSessionDtoSchema, type PanelSessionDto } from "@smartprop/shared";
import { ApiError } from "@/lib/api/errors";
import { authedRequest } from "@/lib/api/server/authed";

/**
 * Sesion verificada por la API (`GET /session`): `userId` para "Asignármelo" y `tenant.timezone` para mostrar
 * fechas y cortes de dia. Reemplaza al `sub` del token leido sin verificar y a la zona de la cookie de perfil.
 * Si falla (red, 5xx), devuelve `null`: la pantalla usa la zona por defecto y no ofrece "Asignármelo". Los
 * redirects de sesion o de pago siguen de largo.
 */
export async function loadPanelSession(returnTo: string): Promise<PanelSessionDto | null> {
  try {
    return await authedRequest("/session", {
      schema: PanelSessionDtoSchema,
      context: "render",
      returnTo,
    });
  } catch (error) {
    if (error instanceof ApiError) return null;
    throw error;
  }
}

/** Zona horaria de la inmobiliaria segun la sesion de la API (`undefined` si no hay). */
export function sessionTimezone(session: PanelSessionDto | null): string | undefined {
  return session?.tenant?.timezone;
}
