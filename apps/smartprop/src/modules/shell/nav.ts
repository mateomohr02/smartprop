import type { TenantStatus } from "@smartprop/shared";
import type { Area } from "@/config/routes";

export interface NavItem {
  label: string;
  /** Ruta sin basePath. Solo las secciones ya construidas la tienen. */
  href?: string;
  /** Pantalla del prototipo a la que corresponde (P1..P8, B1..B3). */
  screen: string;
}

/** Navegacion de cada area. Las secciones sin `href` son placeholders ("Proximamente") hasta su tarea. */
export const NAV: Record<Area, NavItem[]> = {
  panel: [
    { label: "Inicio", href: "/panel", screen: "P1" },
    { label: "Propiedades", href: "/panel/propiedades", screen: "P2" },
    { label: "Leads", href: "/panel/leads", screen: "P4" },
    { label: "Métricas", href: "/panel/metricas", screen: "P6" },
    { label: "Blog", href: "/panel/blog", screen: "S5" },
    { label: "Links con UTM", href: "/panel/links", screen: "P7" },
    { label: "Usuarios", screen: "P2" },
    { label: "Suscripción", href: "/panel/suscripcion", screen: "P8" },
  ],
  admin: [
    { label: "Inmobiliarias", href: "/admin", screen: "B1" },
    { label: "Editor del sitio", screen: "B2" },
    { label: "Revisión y errores", screen: "B3" },
    { label: "Despliegues", screen: "B1" },
    { label: "Auditoría", screen: "B1" },
  ],
};

/** Estados en que la API responde 403 `SUBSCRIPTION_BLOCKED` (L12 H2): solo queda la pantalla de pago. */
export const BLOCKING_STATUSES: readonly TenantStatus[] = ["blocked", "site_suspended", "canceled"];

/** Con el panel bloqueado por falta de pago solo queda disponible la pantalla de pago. */
export const BLOCKED_ALLOWED_HREF = "/panel/suscripcion";

export const ROLE_LABELS = {
  superadmin: "Superadmin",
  owner: "Dueño",
  admin: "Administrador",
  agent: "Agente",
} as const;
