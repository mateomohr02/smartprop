import type {
  BillingNoticeCode,
  FeatureKey,
  PaymentStatus,
  PlanSlug,
  SubscriptionStatus,
  TenantStatus,
} from "@smartprop/shared";
import type { CallFailureKind } from "@/lib/api/server/action-call";

/** Textos de interfaz de la suscripcion (P8) y de los avisos de pago. El panel no usa libreria de i18n: son constantes. */

export const FEATURE_LABELS: Record<FeatureKey, string> = {
  blog: "Blog",
  i18n: "Segundo idioma del sitio",
  "metrics.segmented": "Métricas segmentadas",
  "metrics.funnel": "Embudo y tiempo de primera respuesta",
  "search.unmet.full": "Detalle de lo que buscan y no encuentran",
  management: "Gestión inmobiliaria",
  "market.report": "Informe de mercado de tu zona",
  "visitor.alerts": "Alertas para visitantes",
  ai: "Inteligencia artificial",
  "custom.priority": "Prioridad en funciones a medida",
};

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  pending: "Pendiente",
  approved: "Aprobado",
  rejected: "Rechazado",
  cancelled: "Cancelado",
  refunded: "Reembolsado",
  charged_back: "Contracargo",
};

export const PAYMENT_STATUS_TONES: Record<PaymentStatus, "ok" | "warn" | "muted"> = {
  pending: "muted",
  approved: "ok",
  rejected: "warn",
  cancelled: "muted",
  refunded: "muted",
  charged_back: "warn",
};

export const SUBSCRIPTION_STATUS_LABELS: Record<SubscriptionStatus, string> = {
  active: "Activa",
  past_due: "Pago vencido",
  canceled: "Dada de baja",
};

/** Estado de la inmobiliaria (L11) en palabras del usuario. */
export const TENANT_STATUS_LABELS: Partial<Record<TenantStatus, string>> = {
  active: "Al día",
  provisioning: "En preparación",
  past_due: "Pago vencido",
  blocked: "Panel bloqueado por falta de pago",
  site_suspended: "Sitio suspendido por falta de pago",
  canceled: "Suscripción dada de baja",
};

export const PLAN_TAGLINES: Record<PlanSlug, string> = {
  base: "Todo para tener tu sitio y tu CRM funcionando.",
  premium: "Suma segundo idioma, métricas segmentadas y embudo.",
  pro: "Gestión inmobiliaria e informes de mercado.",
  full: "Inteligencia artificial y funciones a medida.",
};

/**
 * Avisos de pago por codigo (`buildBillingNotices`). `deadline` llega ya formateado (`dd/mm`). Los textos de
 * "vencido" y "bloqueado" son los del prototipo (P1 y P8) con la fecha limite real de la API.
 */
export const NOTICE_TEXT: Record<BillingNoticeCode, (deadline: string) => string> = {
  payment_past_due: (deadline) =>
    `No pudimos cobrar tu suscripción. Regularizá antes del ${deadline} para evitar el bloqueo del panel.`,
  panel_blocked: (deadline) =>
    `No registramos el pago de tu suscripción y el panel está bloqueado hasta que regularices. Tu sitio sigue online y las consultas te siguen llegando por email hasta el ${deadline}.`,
  site_suspended: (deadline) =>
    `Tu sitio está suspendido por falta de pago. Regularizá antes del ${deadline} para evitar la baja de tu suscripción.`,
  subscription_canceled: (deadline) =>
    `Tu suscripción fue dada de baja y tu sitio no está publicado. Tus datos personales se eliminan el ${deadline}. Para reactivarla, escribinos.`,
};

/** Sin fecha (agente, o la API no respondio): el aviso por estado, sin plazo. */
export const NOTICE_FALLBACK: Partial<Record<TenantStatus, string>> = {
  past_due:
    "No pudimos cobrar tu suscripción. Regularizá el pago para evitar el bloqueo del panel.",
  blocked:
    "No registramos el pago de tu suscripción y el panel está bloqueado hasta que regularices. Tu sitio sigue online y las consultas te siguen llegando por email durante el período de gracia.",
  site_suspended:
    "Tu sitio está suspendido por falta de pago. Regularizá el pago para volver a publicarlo.",
  canceled:
    "Tu suscripción fue dada de baja y tu sitio no está publicado. Para reactivarla, escribinos.",
};

/** Un solo texto para la configuracion pendiente: lo usa la explicacion del alta deshabilitada y el 409 `SETUP_REQUIRED`. */
export const SETUP_REQUIRED_TEXT =
  "Para contratar un plan primero tenés que pagar la configuración inicial de tu sitio. Cuando se acredite, vas a poder elegir tu plan.";

export const BANNER = {
  seeSubscription: "Ver mi suscripción",
  askOwner: "Pedile al dueño o a un administrador de tu inmobiliaria que lo regularice.",
} as const;

export const MESSAGES = {
  title: "Suscripción",
  blockedTitle: "Tu suscripción está vencida",
  suspendedTitle: "Tu sitio está suspendido por falta de pago",
  canceledTitle: "Tu suscripción fue dada de baja",
  loading: "Cargando tu suscripción…",
  errorTitle: "No pudimos cargar tu suscripción",
  errorText: "Probá de nuevo en unos minutos. Si el problema sigue, escribinos.",
  retry: "Reintentar",
  contact: "Escribinos",
  contactHint: "¿Dudas? Escribinos.",
  summary: {
    heading: "Tu plan",
    plan: "Plan",
    status: "Estado",
    price: "Precio",
    perMonth: "por mes",
    nextCharge: "Próximo cobro",
    nextChargeNone: "Sin cobro programado",
    periodEnd: "Pagado hasta",
    overdueSince: (days: number) =>
      days === 1 ? "Vencido hace 1 día" : `Vencido hace ${String(days)} días`,
    pendingChange: (plan: string, day: string) => `Tu plan pasa a ${plan} el ${day}.`,
    pendingCycleChange: (cycle: string, day: string) => `Tu período pasa a ${cycle} el ${day}.`,
    pendingPlanAndCycleChange: (plan: string, cycle: string, day: string) =>
      `Tu plan pasa a ${plan} ${cycle} el ${day}.`,
    pendingLabel: "Cambio programado",
    includedHeading: "Incluido en tu plan",
    otherPlanHeading: "Disponible en otro plan",
    baseline:
      "Todos los planes incluyen sitio web, propiedades, CRM de consultas y métricas generales.",
  },
  payments: {
    heading: "Historial de pagos",
    empty: "Todavía no registramos pagos.",
    caption: "Pagos de la suscripción",
    date: "Fecha",
    amount: "Monto",
    status: "Estado",
    reference: "Operación",
    paidAt: "Pagado el",
    noResults: "No hay pagos con esos filtros.",
    previous: "Anterior",
    next: "Siguiente",
    pageOf: (page: number, total: number) => `Página ${String(page)} de ${String(total)}`,
    error: "No pudimos cargar el historial de pagos.",
  },
  plans: {
    heading: "Planes",
    current: "Tu plan actual",
    comingSoon: "Próximamente",
    perMonth: "por mes",
    changeHeading: "Cambiar de plan",
    subscribeHeading: "Elegí tu plan",
    pickLegend: "Plan a contratar",
    pickError: "Elegí un plan para continuar.",
    continueSubscribe: "Contratar con Mercado Pago",
    continueChange: "Cambiar de plan",
    confirmSubscribeTitle: (plan: string) => `Contratar el plan ${plan}`,
    confirmChangeTitle: (plan: string) => `Cambiar al plan ${plan}`,
    confirmCycleTitle: (cycle: string) => `Cambiar al período ${cycle}`,
    currentBadge: "Tu plan actual",
    // `priceText` ya trae el periodo: `$ 45.000 por mes`, `$ 120.000 cada 3 meses`.
    confirmOverdueText: (priceText: string) =>
      `Vas a pagar ${priceText} con Mercado Pago para regularizar tu suscripción. Cuando Mercado Pago confirma el pago se reactiva todo. Te llevamos a Mercado Pago para completarlo: nunca te pedimos los datos de tu tarjeta.`,
    confirmDeferredText: (priceText: string, plan: string, current: string, day: string) =>
      `Pasás al plan ${plan} (${priceText}) cuando termine tu período pagado, el ${day}: hasta entonces seguís con ${current} y no se te cobra de más. Te llevamos a Mercado Pago para autorizarlo: nunca te pedimos los datos de tu tarjeta.`,
    confirmText: (priceText: string) =>
      `Vas a pagar ${priceText} con Mercado Pago. El plan nuevo rige cuando Mercado Pago confirma el primer pago; hasta entonces seguís con el actual. Te llevamos a Mercado Pago para completarlo: nunca te pedimos los datos de tu tarjeta.`,
    confirmProrationText: (plan: string) =>
      `Vamos a calcular la diferencia por los días que te quedan de tu período y te damos un link de pago de Mercado Pago, válido por 48 horas. El plan ${plan} rige cuando se acredita ese pago; hasta entonces seguís con el actual.`,
    confirmCycleText: (priceText: string, cycle: string, day: string) =>
      `Pasás al período ${cycle} (${priceText}) cuando termine tu período pagado, el ${day}. Hasta entonces seguís como hasta ahora. Te llevamos a Mercado Pago para autorizarlo: nunca te pedimos los datos de tu tarjeta.`,
    cycleLegend: "Período de contratación",
    cycleSavings: (percent: number) => `Ahorrás ${String(percent)}% frente a pagar mes a mes`,
    noPriceForCycle: "No tiene precio para este período.",
    sameAsCurrent: "Es tu plan y período actuales.",
    keepCycleToUpgrade: (cycle: string) =>
      `Para subir de plan mantené tu período actual (${cycle}). El cambio de período se pide aparte, después.`,
    confirmButton: "Ir a Mercado Pago",
    confirmContinue: "Continuar",
    redirecting: "Redirigiendo a Mercado Pago…",
    noneForSale:
      "Todavía no hay planes a la venta. Escribinos y te avisamos apenas estén disponibles.",
    noOthers: "No hay otros planes disponibles por ahora.",
    plansError: "No pudimos cargar los planes. Recargá la página para reintentar.",
  },
  complimentary: {
    title: "Sin cargo",
    planWithName: (name: string) => `Plan ${name} · sin cargo`,
    planUnnamed: "Plan bonificado",
    text: "La bonificación de tu inmobiliaria la gestiona SmartBusiness. No tenés nada que pagar ni que contratar desde acá.",
    contactHint: "Si querés pasar a un plan pago o tenés dudas,",
  },
  empty: {
    title: "Todavía no tenés una suscripción activa",
    text: "Elegí un plan y pagá con Mercado Pago para activar tu sitio y tu panel. Si ya pagaste, la confirmación puede demorar unos minutos.",
  },
  overdue: {
    payNow: "Pagar con Mercado Pago",
    onlyAction: "Es la única acción disponible mientras el panel esté bloqueado.",
    changeHint: "También podés contratar otro plan.",
  },
  canceled: {
    text: "Para reactivar tu cuenta escribinos: la reactivación la hace el equipo de SmartProp.",
  },
  returnRejected: "El pago fue rechazado. Probá con otro medio de pago.",
  setup: {
    heading: "Configuración inicial",
    required: "Todavía no tenés el link de pago de la configuración. Escribinos y te lo enviamos.",
    pendingBadge: "Pendiente de pago",
    awaitingBadge: "En acreditación",
    expiredBadge: "Link vencido",
    linkExpired: "El link de pago venció. Escribinos y te enviamos uno nuevo.",
    paidBadge: "Pagada",
    waivedBadge: "Bonificada",
    amount: "Monto",
    expires: "El link vence el",
    payButton: "Pagar configuración",
    awaitingText:
      "Estamos esperando que Mercado Pago confirme tu pago. Si pagaste en efectivo (Rapipago, Pago Fácil) puede demorar. No pagues de nuevo: apenas se acredite se habilita la contratación de tu plan.",
    paidText: (day: string) => `Pagaste la configuración el ${day}.`,
    paidTextNoDate: "La configuración está paga.",
    waivedText: "La configuración fue bonificada: no tenés que pagarla.",
    loadError:
      "No pudimos cargar el estado de la configuración. Recargá la página para reintentar.",
    blockedSignup: SETUP_REQUIRED_TEXT,
  },
  pending: {
    heading: "Cambios pendientes",
    oneAtATime: "Hacés un cambio por vez: para pedir otro, primero cancelá el que está pendiente.",
    scheduledOnly: "Tenés un cambio programado. Para pedir otro, primero cancelalo.",
    prorationHeading: (plan: string) => `Diferencia para subir al plan ${plan}`,
    pendingBadge: "Pendiente de pago",
    awaitingBadge: "En acreditación",
    expiredBadge: "Link vencido",
    expiredText: "El link de pago venció: cancelá este cambio y pedilo de nuevo.",
    amount: "Monto",
    expires: "El link vence el",
    payButton: "Pagar diferencia",
    awaitingText:
      "Estamos esperando que Mercado Pago confirme tu pago. Si pagaste en efectivo (Rapipago, Pago Fácil) puede demorar. No pagues de nuevo.",
    cancelButton: "Cancelar cambio pendiente",
    confirmTitle: "Cancelar el cambio pendiente",
    confirmText:
      "El cambio se cancela y el link de pago deja de valer. Tu plan actual sigue igual. Si ya pagaste, escribinos antes de cancelar.",
    confirmButton: "Sí, cancelar el cambio",
    back: "Volver",
    canceling: "Cancelando…",
    done: "Cambio cancelado.",
    gone: "Ya no hay ningún cambio pendiente. Actualizamos la pantalla.",
    error: "No pudimos cancelar el cambio. Probá de nuevo.",
    forbidden: "Solo el dueño y los administradores pueden cancelar un cambio pendiente.",
    unavailable: "No pudimos cancelar el cambio en este momento. Probá de nuevo en unos minutos.",
  },
  result: {
    prorationTitle: "Pagá la diferencia para subir de plan",
    prorationText: (amount: string) =>
      `La diferencia por los días que te quedan de tu período es ${amount}. El link de pago vale 48 horas.`,
    prorationAfter: "El plan nuevo rige cuando se acredita el pago.",
    prorationButton: "Pagar con Mercado Pago",
    scheduledTitle: "Cambio programado",
    scheduledText: (day: string) =>
      `El cambio rige el ${day}. Hasta entonces seguís como hasta ahora.`,
    scheduledAuthorize: "Para que funcione, autorizá el cobro nuevo en Mercado Pago.",
    scheduledButton: "Autorizar en Mercado Pago",
    appliedTitle: "Cambio aplicado",
    appliedText: "El cambio ya rige y no tiene un cobro adicional.",
  },
  readOnly: {
    title: "Suscripción",
    text: "Solo el dueño y los administradores ven el detalle de la suscripción y de los pagos, y pueden cambiar de plan.",
    status: "Estado de tu inmobiliaria",
  },
} as const;

/** Texto de cada fallo del cobro por tipo (la UI decide por `kind`/`code`, nunca por el texto de la API). */
export function checkoutErrorText(kind: CallFailureKind, code?: string): string {
  if (code === "SETUP_REQUIRED") return SETUP_REQUIRED_TEXT;
  if (code === "INVALID_TRANSITION") {
    return "Tu inmobiliaria está dada de baja: para reactivarla escribinos.";
  }
  if (code === "PENDING_CHANGE_EXISTS")
    return "Hay un cambio pendiente. Cancelalo antes de pedir otro.";
  if (code === "CONFLICT") {
    return "Ya tenés ese plan y período contratados.";
  }
  if (code === "VALIDATION_ERROR") {
    return "Ese cambio no se puede pedir así: si subís de plan, mantené tu período; el cambio de período se pide aparte. Un cambio por vez.";
  }
  if (code === "PLAN_NOT_FOUND") return "Ese plan ya no existe. Recargá la página y elegí otro.";
  if (code === "PLAN_NOT_SELLABLE")
    return "Ese plan todavía no se vende: elegí uno de los disponibles.";
  switch (kind) {
    case "conflict":
      return "Ya tenés contratado ese plan.";
    case "validation":
      return "Ese plan no está disponible para contratar en este momento.";
    case "forbidden":
      return "Solo el dueño y los administradores pueden contratar o cambiar de plan.";
    case "rate_limited":
      return "Hiciste muchos intentos. Esperá un rato y probá de nuevo.";
    case "unavailable":
      return "Mercado Pago no está disponible en este momento. Probá de nuevo en unos minutos.";
    default:
      return "No pudimos iniciar el pago. Probá de nuevo.";
  }
}
