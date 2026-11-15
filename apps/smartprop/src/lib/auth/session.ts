import "server-only";
import { cookies } from "next/headers";
import { decodeAccessClaims, type AccessClaims } from "./claims";
import { COOKIE, readProfile, type SessionProfile } from "./cookies";
import { EXPIRY_MARGIN_SECONDS } from "./guard";

export interface SessionView {
  claims: AccessClaims;
  profile: SessionProfile;
}

/**
 * Lo que las pantallas necesitan mostrar de la sesion actual (solo lectura, solo servidor). El rol sale
 * del access token; el nombre y el estado de la inmobiliaria, de la cookie `sp_profile` (sin ids ni zona horaria: el id del usuario y
 * `Tenant.timezone` salen de `GET /session`, ver `modules/shell/server/loaders`). No autoriza:
 * la API decide en cada request. Devuelve `null` si no hay un access token legible.
 */
export async function getSessionView(
  options: { onlyUnexpired?: boolean } = {},
): Promise<SessionView | null> {
  const jar = await cookies();
  const claims = decodeAccessClaims(jar.get(COOKIE.access)?.value);
  if (claims === null) return null;
  if (options.onlyUnexpired && claims.exp <= Date.now() / 1000 + EXPIRY_MARGIN_SECONDS) return null;
  const profile = readProfile(jar.get(COOKIE.profile)?.value) ?? {
    name: "",
    role: claims.role,
    tenant: null,
  };
  // El rol del token manda sobre el de la cookie de pantalla.
  return {
    claims,
    profile: { ...profile, role: claims.role },
  };
}
