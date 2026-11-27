import type {
  LeadLostReason,
  LeadSource,
  LeadStatus,
  LeadTransitionTarget,
  ManualActivityType,
  MetricPageType,
  TrafficChannel,
  TrafficPlatform,
  VisitStatus,
} from "@smartprop/shared";
import type { CallFailureKind } from "@/lib/api/server/action-call";

/** Textos de interfaz de leads y visitas (P4, P5 y carga manual). El panel todavia no usa una libreria de i18n. */

export const STATUS_LABELS: Record<LeadStatus, string> = {
  new: "Nuevo",
  contacted: "Contactado",
  visit_scheduled: "Visita agendada",
  visited: "Visitado",
  negotiating: "Negociando",
  won: "Ganado",
  lost: "Perdido",
};

export const LOST_REASON_LABELS: Record<LeadLostReason, string> = {
  price: "Precio",
  location: "Ubicación",
  financing: "Financiación",
  no_response: "No respondió",
  went_elsewhere: "Operó en otro lado",
  other: "Otro",
};

export const SOURCE_LABELS: Record<LeadSource, string> = {
  form: "Formulario del sitio",
  manual_whatsapp: "WhatsApp (manual)",
  manual_phone: "Teléfono (manual)",
  manual_office: "Oficina (manual)",
};

/** Origen elegible en la carga manual (P4: "WhatsApp", "Teléfono", "Oficina"). */
export const MANUAL_SOURCE_OPTIONS = {
  manual_whatsapp: "WhatsApp",
  manual_phone: "Teléfono",
  manual_office: "Oficina",
} as const;

export const CHANNEL_LABELS: Record<TrafficChannel, string> = {
  organic_search: "Búsqueda orgánica",
  paid_search: "Búsqueda paga",
  organic_social: "Redes orgánicas",
  paid_social: "Redes pagas",
  ai_assistant: "Asistente de IA",
  referral: "Referido",
  email: "Email",
  messaging: "Mensajería",
  direct: "Directo",
};

export const PLATFORM_LABELS: Record<TrafficPlatform, string> = {
  google: "Google",
  bing: "Bing",
  instagram: "Instagram",
  facebook: "Facebook",
  tiktok: "TikTok",
  chatgpt: "ChatGPT",
  perplexity: "Perplexity",
  gemini: "Gemini",
  copilot: "Copilot",
  claude: "Claude",
  whatsapp: "WhatsApp",
  other: "Otra plataforma",
};

export const PAGE_TYPE_LABELS: Record<MetricPageType, string> = {
  home: "la portada",
  listing: "el listado",
  property_detail: "el detalle de una propiedad",
  blog: "el blog",
  post_detail: "una nota del blog",
  services: "servicios",
  about: "nosotros",
  contact: "contacto",
  legal: "una página legal",
};

export const LOCALE_NAMES = { es: "español", en: "inglés", pt: "portugués" } as const;

export const ACTIVITY_TYPE_OPTIONS: Record<ManualActivityType, string> = {
  note: "Nota",
  call: "Llamada",
};

export const VISIT_STATUS_LABELS: Record<VisitStatus, string> = {
  scheduled: "Agendada",
  completed: "Realizada",
  canceled: "Cancelada",
};

/** Acciones de estado: el texto del boton que lleva el lead a cada destino. */
export const TRANSITION_LABELS: Record<LeadTransitionTarget, string> = {
  contacted: "Contactado",
  visit_scheduled: "Visita agendada",
  visited: "Visitado",
  negotiating: "Negociando",
  won: "Ganado",
  lost: "Perdido",
};

/** Nombre del origen de la consulta para la lista: "Google · Búsqueda orgánica" o el origen manual. */
export function originLabel(item: {
  source: LeadSource;
  channel: TrafficChannel | null;
  platform: TrafficPlatform | null;
}): string {
  if (item.source !== "form") return SOURCE_LABELS[item.source];
  const parts = [
    item.platform ? PLATFORM_LABELS[item.platform] : null,
    item.channel ? CHANNEL_LABELS[item.channel] : null,
  ].filter((part): part is string => part !== null);
  return parts.length > 0 ? parts.join(" · ") : SOURCE_LABELS.form;
}

/** Texto del estado de un lead: "Perdido · Precio" si tiene motivo. */
export function statusText(status: LeadStatus, lostReason: LeadLostReason | null): string {
  if (status === "lost" && lostReason) {
    return `${STATUS_LABELS.lost} · ${LOST_REASON_LABELS[lostReason]}`;
  }
  return STATUS_LABELS[status];
}

export const MESSAGES = {
  list: {
    title: "Leads",
    manualButton: "+ Cargar consulta",
    searchLabel: "Buscar",
    searchPlaceholder: "Nombre del contacto…",
    statusLabel: "Estado",
    allStatuses: "Todos los estados",
    sourceLabel: "Origen",
    allSources: "Todos los orígenes",
    assigneeLabel: "Asignado",
    allAssignees: "Todos",
    mine: "Mis leads",
    unassigned: "Sin asignar",
    fromLabel: "Desde",
    toLabel: "Hasta",
    unseenLabel: "Solo los no leídos",
    listingFilter: (title: string) => `Publicación: ${title}`,
    clearListing: "Ver todas las publicaciones",
    filterButton: "Filtrar",
    clearFilters: "Quitar filtros",
    emptyTitle: "Todavía no recibiste consultas",
    emptyText:
      "Cuando alguien escriba desde tu sitio, aparece acá y te avisamos por email. También podés cargar consultas de WhatsApp o teléfono.",
    emptyCta: "Cargar consulta",
    noResultsTitle: "No hay leads con esos filtros",
    noResultsText: "Probá con otra búsqueda o quitá los filtros.",
    invalidRange: "La fecha inicial no puede ser posterior a la final.",
    loading: "Cargando leads…",
    errorTitle: "No pudimos cargar tus leads",
    errorText: "Probá de nuevo en unos minutos.",
    retry: "Reintentar",
    columns: {
      unseen: "Sin leer",
      contact: "Contacto",
      property: "Propiedad",
      origin: "Origen",
      assigned: "Asignado",
      status: "Estado",
      received: "Recibido",
    },
    extraColumns: {
      channel: "Canal",
      platform: "Plataforma",
      campaign: "Campaña",
      lostReason: "Motivo de pérdida",
      updatedAt: "Actualizado",
      firstResponseAt: "Primera respuesta",
    },
    untitledListing: "Publicación sin título",
    unseenMark: "No leído",
    noListing: "—",
    noAssignee: "Sin asignar",
    page: (page: number, total: number) => `Página ${page} de ${total}`,
    previous: "Anterior",
    next: "Siguiente",
    total: (n: number) => (n === 1 ? "1 lead" : `${n} leads`),
  },
  manual: {
    title: "Cargar consulta rápida",
    name: "Nombre",
    phone: "Teléfono",
    email: "Email",
    source: "Origen",
    listing: "Propiedad (opcional)",
    noListing: "—",
    assignee: "Asignar a",
    unassigned: "Sin asignar",
    message: "Mensaje (opcional)",
    hint: "Solo lo mínimo para que se use: nombre y teléfono o email.",
    save: "Guardar",
    saving: "Guardando…",
    cancel: "Cancelar",
    saved: "Cargamos la consulta.",
  },
  detail: {
    backToList: "Volver a leads",
    notFoundTitle: "No encontramos este lead",
    notFoundText: "Puede que no exista o que el enlace no sea correcto.",
    errorTitle: "No pudimos cargar el lead",
    errorText: "Probá de nuevo en unos minutos.",
    loading: "Cargando el lead…",
    changeStatus: "Cambiar estado",
    applyStatus: "Aplicar",
    markLost: "Perdido…",
    reopen: "Reabrir",
    closedWon: "Este lead se ganó: no admite más cambios de estado.",
    contactTitle: "Contacto",
    anonymized: "Los datos de este contacto fueron anonimizados.",
    noEmail: "Sin email",
    noPhone: "Sin teléfono",
    openWhatsapp: "Abrir WhatsApp",
    callPhone: "Llamar",
    sendEmail: "Enviar email",
    convertToPerson: "Convertir en persona",
    interestTitle: "Interés",
    noInterest: "Consulta general (sin publicación)",
    attributionTitle: "Atribución",
    manualAttribution: "Carga manual: no vino del sitio.",
    consent: (version: number, date: string) =>
      `Consentimiento: texto versión ${version}, aceptado el ${date}.`,
    noConsent: "Sin consentimiento registrado (carga manual).",
    assignedTo: "Asignado a",
    assignedUnassigned: "Sin asignar",
    assignMe: "Asignármelo",
    saveAssignee: "Guardar asignación",
    timelineTitle: "Línea de tiempo",
    noteTitle: "Registrar nota o llamada",
    noteType: "Tipo",
    noteBody: "Texto",
    saveNote: "Guardar",
    visitsTitle: "Visitas",
    noVisits: "Todavía no hay visitas agendadas.",
    scheduleVisit: "Agendar visita",
    visitWhen: "Fecha y hora",
    visitWhenHint: (timeZone: string) => `Hora de ${timeZone}.`,
    visitAgent: "Acompaña",
    visitAgentDefault: "El asignado al lead",
    visitSave: "Agendar",
    visitComplete: "Marcar realizada",
    visitCancel: "Cancelar visita",
    visitHint:
      "Agendar o completar una visita no cambia el estado del lead: cambialo vos con el selector de estado.",
    saving: "Guardando…",
    cancel: "Cancelar",
  },
  lost: {
    title: "¿Por qué se perdió?",
    legend: "Obligatorio (se usa en métricas)",
    confirm: "Marcar perdido",
    cancel: "Cancelar",
    required: "Indicá por qué se perdió el lead",
  },
  done: {
    transitioned: (status: string) => `El lead quedó en "${status}".`,
    reassigned: "Actualizamos la asignación.",
    noteSaved: "Guardamos la actividad.",
    visitScheduled: "Agendamos la visita.",
    visitCompleted: "La visita quedó como realizada.",
    visitCanceled: "La visita quedó cancelada.",
  },
  failures: {
    forbidden: "Tu rol no puede hacer esto. Pedile a un administrador de tu inmobiliaria.",
    notFound: "No encontramos este lead.",
    invalidTransition: "El lead cambió de estado mientras tanto. Actualizamos la pantalla.",
    rateLimited: "Hiciste muchos cambios seguidos. Esperá un momento y probá de nuevo.",
    feature: "Tu plan no incluye esta función.",
    unavailable: "No pudimos conectarnos con el servidor. Probá de nuevo en unos minutos.",
    unknown: "Ocurrió un error inesperado. Probá de nuevo.",
  },
} as const;

/** Texto de un fallo de la API: el caso propio si existe y, si no, el mensaje que mando la API (ya en español). */
export function failureText(
  kind: CallFailureKind,
  code: string | undefined,
  apiMessage: string,
): string {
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
