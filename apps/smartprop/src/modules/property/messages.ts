import type {
  ListingClosedReason,
  ListingOperation,
  ListingStatus,
  ListingTransitionTarget,
  PropertyCondition,
} from "@smartprop/shared";
import type { CallFailureKind } from "@/lib/api/server/action-call";

/** Textos de interfaz de propiedades y publicaciones (P2 y P3). El panel todavia no usa una libreria de i18n. */

export const OPERATION_LABELS: Record<ListingOperation, string> = {
  sale: "Venta",
  rent: "Alquiler",
  temporary: "Temporario",
};

export const STATUS_LABELS: Record<ListingStatus, string> = {
  draft: "Borrador",
  published: "Publicada",
  paused: "Pausada",
  closed: "Cerrada",
};

export const CLOSED_LABELS: Record<ListingClosedReason, string> = {
  sold: "Vendida",
  rented: "Alquilada",
};

export const CONDITION_LABELS: Record<PropertyCondition, string> = {
  new: "A estrenar",
  under_construction: "En construcción",
  excellent: "Excelente",
  good: "Bueno",
  to_renovate: "A refaccionar",
};

export const LOCALE_LABELS = { es: "Español", en: "English", pt: "Português" } as const;

/** Motivo de cierre segun la operacion: una venta se cierra como vendida; alquileres, como alquilada. */
export const CLOSE_REASON_BY_OPERATION: Record<ListingOperation, ListingClosedReason> = {
  sale: "sold",
  rent: "rented",
  temporary: "rented",
};

export const MESSAGES = {
  list: {
    title: "Propiedades",
    newButton: "+ Nueva",
    searchLabel: "Buscar",
    searchPlaceholder: "Buscar…",
    statusLabel: "Estado",
    allStatuses: "Todos los estados",
    operationLabel: "Operación",
    allOperations: "Todas las operaciones",
    typeLabel: "Tipo",
    allTypes: "Todos los tipos",
    filterButton: "Filtrar",
    clearFilters: "Quitar filtros",
    emptyTitle: "Todavía no cargaste propiedades",
    emptyText: "Cargar una propiedad lleva menos de 5 minutos.",
    emptyCta: "Cargar la primera",
    noResultsTitle: "No hay propiedades con esos filtros",
    noResultsText: "Probá con otra búsqueda o quitá los filtros.",
    loading: "Cargando propiedades…",
    errorTitle: "No pudimos cargar tus propiedades",
    errorText: "Probá de nuevo en unos minutos.",
    retry: "Reintentar",
    columns: {
      property: "Propiedad",
      operation: "Operación",
      price: "Precio",
      status: "Estado",
      views30d: "Visitas 30d",
      leads: "Leads",
      currency: "Moneda",
      featured: "Destacada",
      agent: "Agente",
      locality: "Localidad",
      daysOnMarket: "Días en el mercado",
      publishedAt: "Publicada el",
      createdAt: "Creada el",
      updatedAt: "Actualizada el",
    },
    viewsNone: "Sin dato de visitas",
    leadsNone: "Sin dato de leads",
    leadsLinkFor: (title: string, count: number) =>
      `Ver ${count === 1 ? "1 lead" : `${count} leads`} de ${title}`,
    actionsHeader: "Acciones",
    featured: "Destacada",
    page: (page: number, total: number) => `Página ${page} de ${total}`,
    previous: "Anterior",
    next: "Siguiente",
    total: (n: number) => (n === 1 ? "1 publicación" : `${n} publicaciones`),
    daysOnMarket: (n: number) => (n === 1 ? "1 día en el mercado" : `${n} días en el mercado`),
    untitled: "Sin título",
  },
  detail: {
    back: "Propiedades",
    edit: "Editar",
    seeLeads: "Ver consultas",
    listingsNav: "Publicaciones del inmueble",
    noListings: "Este inmueble todavía no tiene publicaciones. Creá una desde el editor.",
    createListing: "Crear publicación",
    photos: "Fotos",
    noPhotos: "Todavía no hay fotos cargadas.",
    location: "Ubicación",
    mapLabel: "Mapa con la ubicación exacta de la propiedad",
    mapZoomIn: "Acercar",
    mapZoomOut: "Alejar",
    noGeo: "Sin ubicación en el mapa. Cargala al editar la propiedad.",
    mapUnavailable: "El mapa no está disponible en este momento.",
    exactNote: "Ubicación exacta: solo la ves vos y tu equipo.",
    floorplan: "Plano",
    property: "Inmueble",
    listing: "Publicación",
    noData: "Sin dato",
    type: "Tipo",
    address: "Dirección",
    place: "Zona",
    exactLocation: "Ubicación en el sitio",
    exactYes: "Se muestra la ubicación exacta",
    exactNo: "Se muestra solo la zona",
    covered: "Superficie cubierta",
    total: "Superficie total",
    rooms: "Ambientes",
    bedrooms: "Dormitorios",
    bathrooms: "Baños",
    age: "Antigüedad",
    years: (n: number) => (n === 0 ? "A estrenar" : n === 1 ? "1 año" : `${n} años`),
    condition: "Estado del inmueble",
    roomDetails: "Ambientes",
    amenities: "Comodidades",
    noAmenities: "Sin comodidades cargadas.",
    operation: "Operación",
    price: "Precio",
    priceHidden: "(en el sitio se muestra “Consultar”)",
    expenses: "Expensas",
    financing: "Financiación",
    financingYes: "Acepta financiación",
    financingNo: "No",
    featured: "Destacada",
    yes: "Sí",
    no: "No",
    agent: "Agente responsable",
    unassigned: "Sin asignar",
    publishedAt: "Publicada el",
    daysOnMarket: "En el mercado",
    noDescription: "Sin descripción.",
    translations: "Traducciones",
    approved: "aprobada",
    draft: "borrador",
    history: "Historial de estados",
    errorTitle: "No pudimos cargar esta publicación",
  },
  actions: {
    edit: "Editar",
    duplicate: "Duplicar",
    publish: "Publicar",
    pause: "Pausar",
    reactivate: "Reactivar",
    markSold: "Marcar vendida",
    markRented: "Marcar alquilada",
    deleteDraft: "Eliminar borrador",
    cancel: "Cancelar",
    working: "Procesando…",
    forListing: (verb: string, title: string) => `${verb}: ${title}`,
  },
  confirm: {
    closeTitle: (title: string, reason: ListingClosedReason) =>
      `¿Marcar "${title}" como ${reason === "sold" ? "vendida" : "alquilada"}?`,
    closeText:
      'La publicación sale del sitio y su página responde "ya no disponible". No se puede volver a abrir: si vuelve al mercado, se crea una publicación nueva. El inmueble se conserva en el panel.',
    closeYes: (reason: ListingClosedReason) =>
      `Sí, marcar ${reason === "sold" ? "vendida" : "alquilada"}`,
    deleteTitle: (title: string) => `¿Eliminar el borrador "${title}"?`,
    deleteText: "El borrador se elimina y no se puede recuperar. El inmueble se conserva.",
    deleteYes: "Sí, eliminar",
  },
  done: {
    published: "La publicación quedó publicada.",
    paused: "La publicación quedó pausada.",
    reactivated: "La publicación se reactivó.",
    closed: "La publicación se cerró. No se puede volver a abrir.",
    duplicated: "Duplicamos el inmueble como borrador.",
    deleted: "Eliminamos el borrador.",
    saved: "Guardamos el borrador.",
    savedChanges: "Guardamos los cambios.",
  } satisfies Record<string, string>,
  failures: {
    forbidden: "Tu rol no puede hacer esto. Pedile a un administrador de tu inmobiliaria.",
    closed:
      "Esta publicación ya está cerrada y no se puede reabrir. Creá una publicación nueva para volver a ofrecerla.",
    invalidTransition: "La publicación cambió de estado. Actualizamos la lista.",
    notFound: "No encontramos el elemento. Puede que ya se haya eliminado.",
    rateLimited: "Hiciste muchos cambios seguidos. Esperá un momento y probá de nuevo.",
    feature: "Tu plan no incluye esta función.",
    unavailable: "No pudimos conectarnos con el servidor. Probá de nuevo en unos minutos.",
    unknown: "Ocurrió un error inesperado. Probá de nuevo.",
    publish: (n: number) =>
      n === 1 ? "Para publicar falta 1 dato:" : `Para publicar faltan ${n} datos:`,
  },
} as const;

/** Texto de un fallo generico de la API que no tiene un caso propio. */
export function failureText(kind: CallFailureKind, code: string | undefined, apiMessage: string) {
  if (code === "LISTING_CLOSED") return MESSAGES.failures.closed;
  if (code === "INVALID_TRANSITION") return MESSAGES.failures.invalidTransition;
  switch (kind) {
    case "forbidden":
      return MESSAGES.failures.forbidden;
    case "not_found":
      return MESSAGES.failures.notFound;
    case "rate_limited":
      return MESSAGES.failures.rateLimited;
    case "feature":
      return MESSAGES.failures.feature;
    case "unavailable":
      return MESSAGES.failures.unavailable;
    case "conflict":
    case "validation":
      return apiMessage || MESSAGES.failures.unknown;
    case "unknown":
      return MESSAGES.failures.unknown;
  }
}

/** Verbo del boton de una transicion. */
export function transitionLabel(
  from: ListingStatus,
  to: ListingTransitionTarget,
  reason?: ListingClosedReason,
): string {
  if (to === "published")
    return from === "paused" ? MESSAGES.actions.reactivate : MESSAGES.actions.publish;
  if (to === "paused") return MESSAGES.actions.pause;
  return reason === "sold" ? MESSAGES.actions.markSold : MESSAGES.actions.markRented;
}
