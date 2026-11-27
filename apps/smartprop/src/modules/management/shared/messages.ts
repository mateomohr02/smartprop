import type { CallFailureKind } from "@/lib/api/server/action-call";

/** Textos de interfaz comunes de la gestion inmobiliaria (estados de pantalla y errores de la API). */
export const SHARED_MESSAGES = {
  groupLabel: "Gestión",
  featureOff: {
    title: "La gestión inmobiliaria no está habilitada",
    text: "Tu plan todavía no incluye este módulo. Si querés usarlo, escribinos y lo activamos para tu inmobiliaria.",
    back: "Volver al panel",
  },
  noPermission: {
    title: "No tenés permiso para ver esta pantalla",
    text: "Pedile al dueño o a un administrador de tu inmobiliaria que lo haga, o que te cambie el rol.",
  },
  loadError: {
    title: "No pudimos cargar los datos",
    text: "Tuvimos un problema al conectarnos. Probá de nuevo en unos segundos.",
    retry: "Reintentar",
  },
  notFound: {
    title: "No encontramos lo que buscás",
    text: "Puede que se haya eliminado o que no pertenezca a tu inmobiliaria.",
  },
  pagination: {
    label: "Paginación",
    previous: "Anterior",
    next: "Siguiente",
    total: (n: number) => (n === 1 ? "1 resultado" : `${n} resultados`),
    page: (page: number, pages: number) => `Página ${page} de ${pages}`,
  },
  filters: {
    button: "Filtros",
    title: "Filtros",
    active: "(hay filtros aplicados)",
    close: "Cerrar",
  },
  failures: {
    forbidden:
      "No tenés permiso para hacer esto. La decisión es de tu inmobiliaria: consultá con el dueño.",
    notFound: "Ya no existe o no pertenece a tu inmobiliaria. Actualizá la página.",
    rateLimited: "Hiciste muchas acciones seguidas. Esperá un momento y probá de nuevo.",
    feature: "La gestión inmobiliaria no está habilitada para tu inmobiliaria.",
    unavailable: "No pudimos conectarnos con el servidor. Probá de nuevo en unos segundos.",
    unknown: "Ocurrió un error inesperado. Probá de nuevo.",
    conflict: "El dato cambió mientras lo editabas. Actualizá la página y probá de nuevo.",
  },
} as const;

/** Texto del fallo de una accion: se decide por `kind` y `code`, nunca por el texto de la API (salvo 409 y 422). */
export function failureText(
  kind: CallFailureKind,
  code: string | undefined,
  apiMessage: string,
): string {
  const t = SHARED_MESSAGES.failures;
  switch (kind) {
    case "forbidden":
      return t.forbidden;
    case "not_found":
      return t.notFound;
    case "rate_limited":
      return t.rateLimited;
    case "feature":
      return t.feature;
    case "unavailable":
      return t.unavailable;
    case "conflict":
    case "validation":
      return apiMessage || (code === undefined ? t.conflict : t.unknown);
    case "unknown":
      return t.unknown;
  }
}
