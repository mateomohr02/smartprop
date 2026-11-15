import { UserRoleSchema, type UserRole } from "@smartprop/shared";
import { z } from "zod";

const MAX_TOKEN_LENGTH = 2048;

const ClaimsSchema = z.object({
  role: UserRoleSchema,
  aud: z.enum(["panel", "admin"]),
  mfa: z.literal(true).optional(),
  exp: z.number().int(),
});

/** Claims del access token que usa el guard de rutas. */
export interface AccessClaims {
  role: UserRole;
  aud: "panel" | "admin";
  mfa: boolean;
  /** Vencimiento, en segundos desde epoch. */
  exp: number;
}

function decodeBase64Url(segment: string): string | null {
  try {
    const base64 = segment.replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

/**
 * Lee los claims del access token SIN verificar la firma (el proxy no tiene el secreto del JWT y no debe
 * tenerlo). Sirve solo para enrutar y para no pedirle a la API lo que ya sabemos; la API revalida el
 * token, el usuario, el rol y la sesion en cada request. Nunca usar esto para autorizar datos.
 */
export function decodeAccessClaims(token: string | undefined): AccessClaims | null {
  if (typeof token !== "string" || token.length === 0 || token.length > MAX_TOKEN_LENGTH) {
    return null;
  }
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const payload = decodeBase64Url(parts[1] ?? "");
  if (payload === null) return null;
  let json: unknown;
  try {
    json = JSON.parse(payload);
  } catch {
    return null;
  }
  const parsed = ClaimsSchema.safeParse(json);
  if (!parsed.success) return null;
  const { role, aud, mfa, exp } = parsed.data;
  return { role, aud, mfa: mfa === true, exp };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Id del usuario (`sub`) del access token, SIN verificar la firma: solo para pantalla (por ejemplo "Asignármelo").
 * Nunca se usa para autorizar ni se manda a la API como si fuera de confianza: la API toma al usuario de su
 * propia sesion. `null` si el token no se puede leer o `sub` no es un UUID.
 */
export function decodeAccessSubject(token: string | undefined): string | null {
  if (typeof token !== "string" || token.length === 0 || token.length > MAX_TOKEN_LENGTH) {
    return null;
  }
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const payload = decodeBase64Url(parts[1] ?? "");
  if (payload === null) return null;
  try {
    const sub: unknown = (JSON.parse(payload) as { sub?: unknown }).sub;
    return typeof sub === "string" && UUID.test(sub) ? sub : null;
  } catch {
    return null;
  }
}
