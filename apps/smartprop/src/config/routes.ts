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
  properties: "/panel/propiedades",
  propertyNew: "/panel/propiedades/nueva",
  leads: "/panel/leads",
  metrics: "/panel/metricas",
  blog: "/panel/blog",
  blogNew: "/panel/blog/nueva",
  utmLinks: "/panel/links",
  adminHome: "/admin",
} as const;

/** Editor de un inmueble (P3). `listing` es el id de la publicacion o `nueva`; `step` es 1, 2 o 3. */
export function propertyEditPath(
  propertyId: string,
  options: { listing?: string; step?: number; operation?: string } = {},
): string {
  const query = new URLSearchParams();
  if (options.listing) query.set("publicacion", options.listing);
  if (options.operation) query.set("operacion", options.operation);
  if (options.step) query.set("paso", String(options.step));
  const suffix = query.size > 0 ? `?${query.toString()}` : "";
  return `${ROUTES.properties}/${propertyId}/editar${suffix}`;
}

/** Editor de una nota del blog (S5 del panel). */
export function blogEditPath(postId: string): string {
  return `${ROUTES.blog}/${postId}/editar`;
}

/** Detalle de un lead (P5). */
export function leadPath(leadId: string): string {
  return `${ROUTES.leads}/${leadId}`;
}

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
