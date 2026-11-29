import type { FeatureKey, UserRole } from "@smartprop/shared";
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
  /**
   * Feature del tenant que habilita el item (p. ej. `management`). Sin esto lo ven todos. Solo ordena el menu: la API
   * responde 403 `FEATURE_NOT_AVAILABLE` igual (el menu no es un control de acceso).
   */
  feature?: FeatureKey;
  /** Grupo del menu: los items consecutivos con el mismo grupo van bajo un encabezado. */
  group?: string;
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
    // Gestion inmobiliaria (D47): el grupo solo aparece con la feature `management` del tenant.
    // Resumen (G1): dueño y admin (el agente no ve montos; la API responde 403). Activo solo en su ruta exacta.
    {
      label: "Resumen",
      href: "/panel/gestion",
      screen: "G1",
      icon: "chart",
      feature: "management",
      group: "Gestión",
      roles: ["owner", "admin"],
    },
    {
      label: "Personas",
      href: "/panel/gestion/personas",
      screen: "G2",
      icon: "user",
      feature: "management",
      group: "Gestión",
      activePrefixes: ["/panel/gestion/personas"],
    },
    {
      label: "Inmuebles",
      href: "/panel/gestion/inmuebles",
      screen: "G3",
      icon: "building",
      feature: "management",
      group: "Gestión",
      activePrefixes: ["/panel/gestion/inmuebles"],
    },
    {
      label: "Contratos",
      href: "/panel/gestion/contratos",
      screen: "G4",
      icon: "article",
      feature: "management",
      group: "Gestión",
      activePrefixes: ["/panel/gestion/contratos"],
    },
    // Cobranzas (G6): dueño y admin siempre; el agente solo si el dueño activó `agentsCanCollect` (la API decide).
    {
      label: "Cobranzas",
      href: "/panel/gestion/cobranzas",
      screen: "G6",
      icon: "card",
      feature: "management",
      group: "Gestión",
      activePrefixes: ["/panel/gestion/cobranzas"],
    },
    // Ajustes y alertas las resuelven dueño y admin: el agente no ve estos items (la API tambien lo rechaza).
    {
      label: "Ajustes",
      href: "/panel/gestion/ajustes",
      screen: "G7",
      icon: "chart",
      feature: "management",
      group: "Gestión",
      roles: ["owner", "admin"],
      activePrefixes: ["/panel/gestion/ajustes"],
    },
    {
      label: "Alertas",
      href: "/panel/gestion/alertas",
      screen: "G12",
      icon: "alert",
      feature: "management",
      group: "Gestión",
      roles: ["owner", "admin"],
      activePrefixes: ["/panel/gestion/alertas"],
    },
    // Liquidaciones a propietarios (G8): dueño y admin (la API también lo exige).
    {
      label: "Liquidaciones",
      href: "/panel/gestion/liquidaciones",
      screen: "G8",
      icon: "article",
      feature: "management",
      group: "Gestión",
      roles: ["owner", "admin"],
      activePrefixes: ["/panel/gestion/liquidaciones"],
    },
    // Gastos (G9): dueño y admin (la API tambien rechaza al agente).
    {
      label: "Gastos",
      href: "/panel/gestion/gastos",
      screen: "G9",
      icon: "list",
      feature: "management",
      group: "Gestión",
      roles: ["owner", "admin"],
      activePrefixes: ["/panel/gestion/gastos"],
    },
    // Caja y bancos (G10) es de dueño y admin. La cuenta corriente (G11) se abre desde el contrato y la persona.
    {
      label: "Caja y bancos",
      href: "/panel/gestion/caja",
      screen: "G10",
      icon: "card",
      feature: "management",
      group: "Gestión",
      roles: ["owner", "admin"],
      activePrefixes: ["/panel/gestion/caja", "/panel/gestion/cuenta-corriente"],
    },
    // Reportes (G13): morosidad, contratos vigentes y libro diario en CSV. Solo dueño y admin (la API tambien lo decide).
    {
      label: "Reportes",
      href: "/panel/gestion/reportes",
      screen: "G13",
      icon: "list",
      feature: "management",
      group: "Gestión",
      roles: ["owner", "admin"],
      activePrefixes: ["/panel/gestion/reportes"],
    },
    // Importar desde planilla (G14, L20): dueño y admin (la API tambien rechaza al agente).
    {
      label: "Importar",
      href: "/panel/gestion/importar",
      screen: "G14",
      icon: "plus",
      feature: "management",
      group: "Gestión",
      roles: ["owner", "admin"],
      activePrefixes: ["/panel/gestion/importar"],
    },
    // Configuración del módulo (G15): el dueño la cambia; el admin la ve en solo lectura (la API decide).
    {
      label: "Configuración",
      href: "/panel/gestion/configuracion",
      screen: "G15",
      icon: "list",
      feature: "management",
      group: "Gestión",
      roles: ["owner", "admin"],
      activePrefixes: ["/panel/gestion/configuracion"],
    },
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
    // B5 · Índices de ajuste (ICL e IPC): valores del proveedor y carga manual.
    {
      label: "Índices",
      href: "/admin/indices",
      screen: "B5",
      icon: "chart",
      primary: true,
      activePrefixes: ["/admin/indices"],
    },
    { label: "Despliegues", screen: "B1", icon: "server" },
    { label: "Auditoría", screen: "B1", icon: "list" },
  ],
};

/**
 * Items del menu que ve un rol (el agente no ve «Usuarios»: D10) en un tenant con esas features. Un item con `feature`
 * solo aparece si el tenant la tiene: sin `features` (o con la feature apagada) el grupo «Gestión» no se muestra.
 */
export function navFor(
  area: Area,
  role: UserRole,
  features: readonly FeatureKey[] = [],
): NavItem[] {
  return NAV[area].filter(
    (item) =>
      (item.roles === undefined || item.roles.includes(role)) &&
      (item.feature === undefined || features.includes(item.feature)),
  );
}

/** Con el panel bloqueado por falta de pago solo queda disponible la pantalla de pago. */
export const BLOCKED_ALLOWED_HREF = "/panel/suscripcion";

export const ROLE_LABELS = {
  superadmin: "Superadmin",
  owner: "Dueño",
  admin: "Administrador",
  agent: "Agente",
} as const;
