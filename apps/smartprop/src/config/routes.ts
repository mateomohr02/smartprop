/** Rutas de la app. Las rutas internas NO llevan el basePath: Next lo agrega solo (links, redirect, proxy). */
export const BASE_PATH = "/smartprop";

export const ROUTES = {
  login: "/ingresar",
  twoFactor: "/ingresar/2fa",
  forgotPassword: "/recuperar",
  resetPassword: "/restablecer",
  acceptInvitation: "/invitacion",
  renewSession: "/sesion/renovar",
  subscriptionBlocked: "/sesion/bloqueada",
  panelHome: "/panel",
  panelSubscription: "/panel/suscripcion",
  adminHome: "/admin",
} as const;

export type Area = "panel" | "admin";

export const AREA_PREFIX: Record<Area, string> = { panel: "/panel", admin: "/admin" };

/** Area a la que pertenece una ruta (por prefijo de segmento completo), o null si es publica. */
export function areaOfPath(pathname: string): Area | null {
  for (const area of ["panel", "admin"] as const) {
    const prefix = AREA_PREFIX[area];
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) return area;
  }
  return null;
}
