import type {
  DeviceType,
  MetricRejectionReason,
  SearchBedroomsBucket,
  UtmPlacement,
} from "@smartprop/shared";
import type { CallFailureKind } from "@/lib/api/server/action-call";

/**
 * Textos de interfaz de las metricas (P1, P6, P7 y la columna "Visitas 30d" de P2). El panel todavia no usa una
 * libreria de i18n: todo texto es una constante en espanol.
 */

export const DEVICE_LABELS: Record<DeviceType, string> = {
  mobile: "Celular",
  tablet: "Tablet",
  desktop: "Computadora",
};

export const BEDROOMS_LABELS: Record<SearchBedroomsBucket, string> = {
  any: "Cualquier cantidad de dormitorios",
  "1": "1 dormitorio",
  "2": "2 dormitorios",
  "3": "3 dormitorios",
  "4_plus": "4 dormitorios o más",
};

export const REJECTION_LABELS: Record<MetricRejectionReason, string> = {
  invalid_payload: "Datos mal formados",
  bot_user_agent: "Robots conocidos",
  visitor_rate_exceeded: "Demasiados eventos por minuto",
  spam_referrer: "Referidos de spam",
  duplicate: "Eventos repetidos",
  lead_honeypot: "Formulario: campo trampa",
  lead_turnstile: "Formulario: desafío anti-robots",
  lead_rate_limited: "Formulario: límite de envíos",
};

export const PLACEMENT_HINTS: Record<UtmPlacement, string> = {
  instagram_bio: "Pegalo en el link de tu perfil.",
  instagram_story: "Usalo en el sticker de link de la historia.",
  tiktok: "Pegalo en el link de tu perfil de TikTok.",
  whatsapp_status: "Pegalo en el estado o en un mensaje.",
  email: "Usalo en el botón o link de tu email.",
};

/** Etiquetas de las dimensiones del resumen que arman las tablas de P6. */
export const DIMENSION_LABELS = {
  channel: "Canal",
  platform: "Plataforma",
  campaign: "Campaña",
  country: "País",
  device: "Dispositivo",
} as const;

export const MESSAGES = {
  shared: {
    noData: "Sin dato",
    others: "Otras campañas",
    dash: "—",
    liveNotice:
      "Los datos están en tiempo real, incluido el día de hoy: se actualizan solos cada minuto y al volver a esta pestaña.",
    pendingDays:
      "Hay días pendientes de procesar; los números de esas fechas pueden estar incompletos.",
    lockedTitle: "Disponible en otro plan",
    lockedText: "Esta sección no está incluida en tu plan actual.",
    lockedCta: "Ver mi suscripción",
    sectionError: "No pudimos cargar esta sección. Probá de nuevo en unos minutos.",
    retry: "Reintentar",
    loading: "Cargando métricas…",
    errorTitle: "No pudimos cargar las métricas",
    errorText: "Probá de nuevo en unos minutos.",
    tableView: "Ver los datos en una tabla",
    chartSummary: (what: string, total: string, from: string, to: string) =>
      `${what}: ${total} entre ${from} y ${to}.`,
    chartMax: (max: string) => `Máximo: ${max}`,
    periodHeader: "Período",
    tableOf: (title: string) => `Tabla: ${title}`,
    noVisits: (from: string, to: string) => `Todavía no hay visitas entre ${from} y ${to}.`,
    /** D39: barras apiladas por origen. */
    sourceLegend: "Origen de las visitas",
    sourceTotal: "en total",
    sourceTotalHeader: "Total",
    sourceNone: "sin visitas",
  },
  home: {
    title: "Inicio",
    greeting: (name: string) => (name ? `Hola, ${name}` : "Hola"),
    kpiListings: "Publicaciones activas",
    kpiVisits: "Visitas (7 días)",
    deltaLabel: "respecto de los 7 días anteriores",
    kpiLeads: "Consultas nuevas (7 días)",
    unanswered: (count: string) => `${count} sin responder`,
    kpiResponse: "1.ª respuesta (prom.)",
    responseLocked: "No incluido en tu plan",
    responseEmpty: "Sin datos todavía",
    visitsTitle: "Visitas",
    granularityLabel: "Agrupar las visitas por",
    granularityVisible: "Agrupar por",
    granularity: { day: "Diario", week: "Semanal", month: "Mensual" },
    chartWhat: "Visitas",
    recentTitle: "Últimas consultas",
    recentEmpty: "Todavía no recibiste consultas.",
    recentAll: "Ver todas las consultas",
    columns: {
      contact: "Contacto",
      property: "Propiedad",
      origin: "Origen",
      status: "Estado",
      age: "Recibida",
    },
    noListing: "Consulta general",
    shortcutsTitle: "Accesos",
    shortcuts: {
      newProperty: "Cargar propiedad",
      leads: "Ver leads",
      metrics: "Ver métricas",
      utm: "Crear link para Instagram",
    },
    emptyTitle: "Todavía no hay datos",
    emptyText:
      "Cargá tu primera propiedad y compartí tu sitio para empezar a ver visitas y consultas.",
    emptyPrimary: "Cargar propiedad",
    emptySecondary: "Crear link para Instagram",
    sectionRange: (from: string, to: string) => `Del ${from} al ${to}`,
  },
  report: {
    title: "Métricas",
    periodLabel: "Período",
    rangeFormLabel: "Período de las métricas",
    presets: { "7": "Últimos 7 días", "30": "Últimos 30 días", "90": "Últimos 90 días" },
    fromLabel: "Desde",
    toLabel: "Hasta",
    custom: "Personalizado",
    apply: "Aplicar",
    invalidRange: "El período no es válido: usamos los últimos 30 días.",
    rangeShown: (from: string, to: string, timeZone: string) =>
      `Del ${from} al ${to} (días de ${timeZone}).`,
    kpiVisits: "Visitas",
    visitsHint: "Entradas al sitio",
    kpiPageViews: "Páginas vistas",
    pageViewsHint: "Todas las páginas que se abrieron",
    kpiUnique: "Visitantes únicos/día (suma)",
    kpiLeads: "Leads",
    kpiConversion: "Conversión",
    conversionHint: "Leads sobre visitas",
    pagesTitle: "Páginas vistas por tipo de página",
    pagesIntro: "Qué partes del sitio se miran más. Una visita puede sumar varias páginas vistas.",
    pagesEmpty: "Todavía no hay páginas vistas en este período.",
    pageTypes: {
      home: "Portada",
      listing: "Listado de propiedades",
      property_detail: "Detalle de una propiedad",
      blog: "Blog",
      post_detail: "Nota del blog",
      services: "Servicios",
      about: "Nosotros",
      contact: "Contacto",
      legal: "Páginas legales",
    },
    channelVisitsTitle: "Visitas por canal de origen",
    channelVisitsIntro:
      "De dónde llegan las visitas: buscadores, redes, links con UTM, directo. Solo cuenta la entrada al sitio.",
    visitsTitle: "Visitas por período",
    intentTitle: "Intención de contacto",
    intentEmpty: "Todavía no hay clics ni consultas en este período.",
    intentRows: {
      whatsapp: "WhatsApp",
      form: "Formulario",
      phone: "Llamada",
      contact: "Botón de contacto",
    },
    columnsIntent: { type: "Tipo", count: "Cantidad", share: "Porcentaje" },
    blogTitle: "Blog",
    blogText: (reads: string, shares: string) => `${reads} lecturas · ${shares} compartidos`,
    topTitle: "Publicaciones más vistas",
    topEmpty: "Todavía no hay visitas a publicaciones en este período.",
    topColumns: { listing: "Publicación", views: "Vistas" },
    untitled: "Publicación sin título",
    trafficTitle: "Origen del tráfico",
    trafficColumns: {
      channel: "Canal",
      platform: "Plataforma",
      campaign: "Campaña",
      visits: "Visitas",
      pageViews: "Páginas vistas",
      leads: "Leads",
      won: "Ganados",
    },
    trafficEmpty: "Todavía no hay visitas con origen en este período.",
    trafficNote:
      'Las visitas son las entradas al sitio y son las que traen el origen; las páginas vistas que no son de entrada figuran como "Sin dato". El canal de asistentes de IA es un piso, no el total.',
    campaignCap: 'Se muestran las campañas más frecuentes; el resto se agrupa en "Otras campañas".',
    geoTitle: "Visitas por país y dispositivo",
    geoColumns: { country: "País", device: "Dispositivo", visits: "Visitas", unique: "Únicos/día" },
    geoEmpty: "Todavía no hay visitas con ubicación en este período.",
    hiddenCells:
      "Por privacidad, ocultamos las combinaciones con menos de 3 visitantes únicos en un día. Por eso este detalle puede sumar menos que el total.",
    funnelTitle: "Embudo por publicación",
    funnelLabel: "Publicación",
    funnelNone: "Todavía no tenés publicaciones para analizar.",
    funnelApply: "Ver embudo",
    funnelColumns: { step: "Paso", count: "Cantidad", rate: "Del paso anterior" },
    funnelSteps: {
      views: "Vistas",
      interactions: "Interacciones (WhatsApp, llamada, contacto, compartir)",
      leads: "Leads",
      visits: "Visitas agendadas",
      won: "Ganados",
    },
    funnelDays: (days: number) => (days === 1 ? "1 día publicada" : `${days} días publicada`),
    funnelNeverPublished: "Nunca se publicó",
    funnelNotFound: "No encontramos esa publicación.",
    leadsTitle: "Leads",
    leadsColumns: { received: "Recibidos", open: "Abiertos", won: "Ganados", lost: "Perdidos" },
    bySourceTitle: "Por origen",
    bySourceEmpty: "No recibiste leads en este período.",
    firstResponseTitle: "Tiempo de primera respuesta",
    firstResponseText: (average: string, median: string, sample: number) =>
      `Promedio ${average} · mediana ${median} (sobre ${sample} ${sample === 1 ? "lead" : "leads"})`,
    firstResponseEmpty: "Todavía no hay leads con primera respuesta en este período.",
    firstResponseNote: "No cuenta los leads que pasaron directo de nuevo a perdido.",
    lostTitle: "Motivos de pérdida",
    lostEmpty: "No hubo leads perdidos en este período.",
    lockedInline: "No incluido en tu plan.",
    unmetTitle: "Búsquedas sin resultados",
    unmetIntro: "Lo que la gente busca en tu sitio y no encuentra, de mayor a menor.",
    unmetNoResults: "No hay combinaciones con esos filtros.",
    unmetColumns: {
      operation: "Operación",
      type: "Tipo",
      zone: "Zona",
      bedrooms: "Dormitorios",
      price: "Precio",
      searches: "Búsquedas",
      zero: "Sin resultados",
    },
    unmetEmpty: "No hubo búsquedas sin resultados en este período.",
    unmetLimited: (limit: number) =>
      `Tu plan muestra las ${limit} combinaciones principales. El detalle completo, con paginación, está en otro plan.`,
    unmetAnyType: "Cualquier tipo",
    unmetAnyZone: "Cualquier zona",
    unmetAnyOperation: "Cualquier operación",
    unmetAnyPrice: "Cualquier precio",
    unmetTotal: (n: number) => (n === 1 ? "1 combinación" : `${n} combinaciones`),
    priceRange: (currency: string, min: string, max: string | null) =>
      max === null ? `${currency} ${min} o más` : `${currency} ${min} a ${max}`,
    pagePrev: "Anterior",
    pageNext: "Siguiente",
    page: (page: number, total: number) => `Página ${page} de ${total}`,
    rejectionsTitle: "Eventos descartados",
    rejectionsIntro:
      "Visitas y envíos que filtramos antes de contarlos (robots, spam, repetidos). Sirve para calibrar los filtros.",
    rejectionsColumns: { reason: "Motivo", count: "Eventos" },
    rejectionsEmpty: "No descartamos eventos en este período.",
    rejectionsTotal: "Total",
  },
  listingMetrics: {
    title: "Métricas de la publicación",
    intro: "Cómo le va a esta publicación en tu sitio, en el período elegido.",
    impressions: "Apariciones en búsquedas",
    impressionsHint: "Veces que salió en un listado de resultados",
    views: "Vistas del detalle",
    viewsBySourceTitle: "Vistas del detalle por origen",
    viewsBySourceSummary: (total: string, from: string, to: string) =>
      `Vistas del detalle por origen: ${total} entre ${from} y ${to}.`,
    viewsHint: "Veces que se abrió su página",
    unique: "Visitantes únicos",
    uniqueHint: "Suma de únicos por día",
    leads: "Consultas",
    leadsHint: "Leads de esta publicación",
    rateViews: "Vistas sobre apariciones",
    rateViewsHint: "Cuántas apariciones terminan en una vista",
    rateLeads: "Consultas sobre vistas",
    rateLeadsHint: "Cuántas vistas terminan en una consulta",
    channelTitle: "Por canal de origen",
    campaignTitle: "Por campaña",
    columns: { channel: "Canal", campaign: "Campaña", views: "Vistas", leads: "Consultas" },
    noChannel: "Sin origen (carga manual)",
    noCampaign: "Sin campaña",
    channelEmpty: "Todavía no hay vistas ni consultas con origen en este período.",
    campaignEmpty: "No hay campañas con datos en este período.",
    campaignCap: (n: number) => `Se muestran las ${n} campañas con más vistas.`,
    emptyAll: "Todavía no hay datos de esta publicación en el período elegido.",
    errorTitle: "No pudimos cargar las métricas de esta publicación",
  },
  utm: {
    title: "Links con UTM",
    intro: "Creá un link para compartir y medir de dónde llegan las visitas de tus redes.",
    destination: "Destino",
    destinationHome: "Home del sitio",
    destinationNoListings:
      "Todavía no tenés publicaciones activas: podés generar el link de la home.",
    placement: "¿Dónde lo vas a compartir?",
    campaign: "Campaña (opcional)",
    campaignPlaceholder: "ej. loteo-norte",
    campaignHint:
      "Letras minúsculas, números, guiones y guión bajo, hasta 64 caracteres. Sirve para separar tus acciones en las métricas.",
    generate: "Generar link",
    generating: "Generando…",
    resultTitle: "Tu link",
    copy: "Copiar",
    copied: "Link copiado.",
    copyFailed: "No pudimos copiar. Seleccioná el link y copialo a mano.",
    paramsTitle: "Parámetros que se agregan",
    paramsColumns: { name: "Parámetro", value: "Valor" },
    hint: 'Sin este link, las visitas desde la app de Instagram o TikTok suelen aparecer como "directo".',
    errorTitle: "No pudimos generar el link",
  },
} as const;

const UTM_CONFLICT_NEXT = "Revisá el estado del sitio y de la publicación y volvé a intentar.";
const UTM_CONFLICT_FALLBACK =
  "Todavía no se puede armar este link: el sitio necesita su dominio propio y estar publicado, y la publicación tiene que estar publicada.";

function conflictText(apiMessage: string | undefined): string {
  const reason = apiMessage?.trim() ?? "";
  // Solo texto corto en español, sin rastros tecnicos: lo demas se reemplaza por el aviso general.
  if (reason.length < 10 || reason.length > 200 || /[<>{}]|stack|error|undefined/i.test(reason)) {
    return UTM_CONFLICT_FALLBACK;
  }
  return `${reason} ${UTM_CONFLICT_NEXT}`;
}

/** Texto de un fallo de la generacion de links (la API decide; el panel solo lo explica). */
export function utmFailureText(
  kind: CallFailureKind,
  code: string | undefined,
  apiMessage?: string,
): string {
  if (code === "SUBSCRIPTION_BLOCKED") return "Tu suscripción está bloqueada.";
  switch (kind) {
    case "conflict":
      // 409: todavia no se puede armar el link (sitio sin dominio, sitio sin publicar, publicacion no publicada). La API
      // distingue el motivo solo en el `message` (ya en español; los codigos propios son un pedido de contrato): se
      // muestra ese motivo si es un texto razonable, con el paso siguiente; si no, un texto general.
      return conflictText(apiMessage);
    case "validation":
      return "Revisá los datos ingresados.";
    case "forbidden":
      return "No tenés permiso para generar links.";
    case "not_found":
      return "No pudimos generar el link para ese destino. Actualizá la página y probá de nuevo.";
    case "rate_limited":
      return "Hiciste demasiados pedidos seguidos. Esperá un momento y probá de nuevo.";
    case "unavailable":
      return "No pudimos conectarnos con el servidor. Probá de nuevo en unos minutos.";
    case "feature":
      return "El generador de links no está incluido en tu plan.";
    default:
      return "Ocurrió un error inesperado. Probá de nuevo.";
  }
}
