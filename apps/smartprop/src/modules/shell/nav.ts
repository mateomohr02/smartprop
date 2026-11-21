import type { UserRole } from "@smartprop/shared";
import type { Area } from "@/config/routes";

export type NavIconName =
  | "home"
  | "building"
  | "users"
  | "chart"
  | "article"
  | "link"
  | "user"
  | "card"
  | "shield"
  | "alert"
  | "server"
  | "list"
  | "clock"
  | "menu"
  | "close"
  | "search"
  | "plus"
  | "lock"
  | "eye"
  | "message";

export interface NavItem {
  label: string;
  /** Ruta sin basePath. Solo las secciones ya construidas la tienen. */
  href?: string;
  /** Pantalla del prototipo a la que corresponde (P1..P8, B1..B3). */
  screen: string;
  /** Prefijos de ruta bajo los que el item sigue marcado como activo (p. ej. el detalle de una inmobiliaria). */
  activePrefixes?: readonly string[];
  icon: NavIconName;
  /** Seccion principal: va tambien en la navegacion inferior del movil. */
  primary?: boolean;
  /** Roles que ven el item. Sin esto lo ven todos. Solo ordena el menu: la API decide el acceso (D10). */
  roles?: readonly UserRole[];
}

/** Navegacion de cada area. Las secciones sin `href` son placeholders ("Proximamente") hasta su tarea. */
export const NAV: Record<Area, NavItem[]> = {
  panel: [
    { label: "Inicio", href: "/panel", screen: "P1", icon: "home", primary: true },
    {
      label: "Propiedades",
      href: "/panel/propiedades",
      screen: "P2",
      icon: "building",
      primary: true,
    },
    { label: "Leads", href: "/panel/leads", screen: "P4", icon: "users", primary: true },
    { label: "Métricas", href: "/panel/metricas", screen: "P6", icon: "chart", primary: true },
    { label: "Blog", href: "/panel/blog", screen: "S5", icon: "article" },
    { label: "Links con UTM", href: "/panel/links", screen: "P7", icon: "link" },
    {
      label: "Usuarios",
      href: "/panel/usuarios",
      screen: "P2",
      icon: "user",
      roles: ["owner", "admin"],
    },
    { label: "Suscripción", href: "/panel/suscripcion", screen: "P8", icon: "card" },
  ],
  admin: [
    {
      label: "Inmobiliarias",
      href: "/admin",
      screen: "B1",
      icon: "building",
      primary: true,
      activePrefixes: ["/admin/inmobiliarias"],
    },
    {
      label: "Revisión y errores",
      href: "/admin/revision",
      screen: "B3",
      icon: "alert",
      primary: true,
      activePrefixes: ["/admin/revision"],
    },
    { label: "Despliegues", screen: "B1", icon: "server" },
    { label: "Auditoría", screen: "B1", icon: "list" },
  ],
};

/** Items del menu que ve un rol (el agente no ve «Usuarios»: D10). */
export function navFor(area: Area, role: UserRole): NavItem[] {
  return NAV[area].filter((item) => item.roles === undefined || item.roles.includes(role));
}

/** Con el panel bloqueado por falta de pago solo queda disponible la pantalla de pago. */
export const BLOCKED_ALLOWED_HREF = "/panel/suscripcion";

export const ROLE_LABELS = {
  superadmin: "Superadmin",
  owner: "Dueño",
  admin: "Administrador",
  agent: "Agente",
} as const;
