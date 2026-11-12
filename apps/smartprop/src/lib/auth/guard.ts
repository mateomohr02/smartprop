import { areaOfPath, ROUTES } from "@/config/routes";
import type { AccessClaims } from "./claims";
import { sanitizeNext } from "./safe-next";

/** Segundos de margen: un token que vence en menos de esto se renueva antes de usarlo. */
export const EXPIRY_MARGIN_SECONDS = 10;

export type GuardDecision =
  | { type: "allow" }
  /** `to` es una ruta interna SIN basePath (Next lo agrega). */
  | { type: "redirect"; to: string }
  /** Hay refresh token pero no un access token vigente: hay que renovar y volver a decidir. */
  | { type: "refresh" };

export interface GuardInput {
  /** Ruta sin basePath. */
  pathname: string;
  search?: string;
  claims: AccessClaims | null;
  hasRefreshToken: boolean;
  nowSeconds: number;
}

export function loginRedirect(pathname: string, search = ""): string {
  const next = sanitizeNext(`${pathname}${search}`);
  return next === null ? ROUTES.login : `${ROUTES.login}?next=${encodeURIComponent(next)}`;
}

/**
 * Guard por prefijo y rol (L12). `/panel/**` es para owner|admin|agent; `/admin/**` es para el
 * superadmin con 2FA completo. Rol equivocado: se lo lleva a su area. No es la barrera de seguridad
 * (la API revalida todo en cada request): evita mostrar el shell a quien no corresponde.
 */
export function decideAccess(input: GuardInput): GuardDecision {
  const area = areaOfPath(input.pathname);
  if (area === null) return { type: "allow" };

  const { claims } = input;
  const valid = claims !== null && claims.exp - EXPIRY_MARGIN_SECONDS > input.nowSeconds;

  if (!valid) {
    return input.hasRefreshToken
      ? { type: "refresh" }
      : { type: "redirect", to: loginRedirect(input.pathname, input.search) };
  }

  const isSuperadmin = claims.role === "superadmin";
  if (area === "admin") {
    if (isSuperadmin && claims.mfa && claims.aud === "admin") return { type: "allow" };
    // Superadmin sin 2FA completo: vuelve a iniciar el login (paso de contrasena + codigo).
    if (isSuperadmin) return { type: "redirect", to: loginRedirect(input.pathname, input.search) };
    return { type: "redirect", to: ROUTES.panelHome };
  }

  if (!isSuperadmin && claims.aud === "panel") return { type: "allow" };
  return { type: "redirect", to: ROUTES.adminHome };
}

/** Area de aterrizaje de un rol (L12). */
export function homeForRole(role: AccessClaims["role"]): string {
  return role === "superadmin" ? ROUTES.adminHome : ROUTES.panelHome;
}

/**
 * A donde mandar a quien abre el login con claims vigentes, o `null` si debe ver el formulario. Usa la
 * MISMA decision que el guard: si el guard no lo dejaria entrar a su area (p. ej. superadmin sin `mfa`),
 * no se lo manda alla, o rebotaria login <-> admin.
 */
export function signedInLanding(claims: AccessClaims, nowMs: number = Date.now()): string | null {
  const home = homeForRole(claims.role);
  const decision = decideAccess({
    pathname: home,
    claims,
    hasRefreshToken: false,
    nowSeconds: Math.floor(nowMs / 1000),
  });
  return decision.type === "allow" ? home : null;
}
