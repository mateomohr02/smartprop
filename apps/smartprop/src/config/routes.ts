/** Rutas de la app. Las rutas internas NO llevan el basePath: Next lo agrega solo (links, redirect, proxy). */
export const BASE_PATH = "/smartprop";

export const ROUTES = {
  login: "/ingresar",
  twoFactor: "/ingresar/2fa",
  forgotPassword: "/recuperar",
  resetPassword: "/restablecer",
  acceptInvitation: "/invitacion",
  renewSession: "/sesion/renovar",
  /** D28 · la API manda aca al navegador tras validar a Google; canjea el ticket y fija las cookies. */
  googleHandoff: "/sesion/google",
  /** D28 · el boton de Google apunta aca: fija el `binding` del navegador y redirige a la API (`/auth/google/start?bh=`). */
  googleStart: "/sesion/google/inicio",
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
  users: "/panel/usuarios",
  adminHome: "/admin",
  adminReview: "/admin/revision",
} as const;

/** Detalle de una inmobiliaria en el backoffice (B1). Se identifica por id: la API no resuelve por slug. */
export function adminTenantPath(tenantId: string): string {
  return `/admin/inmobiliarias/${tenantId}`;
}

/** Onboarding de una inmobiliaria (pasos de `onboard` y checklist guiada). */
export function adminOnboardingPath(tenantId: string): string {
  return `${adminTenantPath(tenantId)}/onboarding`;
}

/** Editor de configuracion del sitio de una inmobiliaria (B2). */
export function adminSitePath(tenantId: string): string {
  return `${adminTenantPath(tenantId)}/sitio`;
}

/** Exportacion de datos de una inmobiliaria (D25). */
export function adminExportPath(tenantId: string): string {
  return `${adminTenantPath(tenantId)}/exportacion`;
}

/** Detalle de un error agrupado (B3). */
export function adminErrorPath(errorId: string): string {
  return `${ROUTES.adminReview}/errores/${errorId}`;
}

/** Ficha de un inmueble (D34): datos completos y metricas. `listing` elige la publicacion que se muestra. */
export function propertyPath(propertyId: string, options: { listing?: string } = {}): string {
  const suffix = options.listing ? `?publicacion=${encodeURIComponent(options.listing)}` : "";
  return `${ROUTES.properties}/${propertyId}${suffix}`;
}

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
