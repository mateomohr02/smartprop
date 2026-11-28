import type {
  InstallmentLineKind,
  InstallmentReviewReason,
  InstallmentStatus,
} from "@smartprop/shared";
import type { CallFailureKind } from "@/lib/api/server/action-call";
import { failureText as sharedFailureText } from "@/modules/management/shared/messages";

/** Textos de interfaz de las cuotas (pestaña «Cuotas» de la ficha del contrato, G5). */

export const STATUS_LABELS: Record<InstallmentStatus, string> = {
  draft: "Borrador",
  issued: "Emitida",
  partial: "Cobro parcial",
  paid: "Pagada",
  void: "Anulada",
};

export const STATUS_TONES = {
  draft: "warn",
  issued: "neutral",
  partial: "warn",
  paid: "ok",
  void: "muted",
} as const satisfies Record<InstallmentStatus, string>;

export const LINE_KIND_LABELS: Record<InstallmentLineKind, string> = {
  rent: "Alquiler",
  expenses: "Expensas",
  utilities: "Servicios",
  charge: "Otro cargo",
  discount: "Descuento",
};

/** Por qué una cuota quedó en borrador: qué pasó y qué tiene que hacer la persona. */
export const REVIEW_REASON_TEXTS: Record<
  InstallmentReviewReason,
  { label: string; title: string; text: string }
> = {
  partial_period: {
    label: "Período parcial",
    title: "El período está incompleto",
    text: "El contrato empieza o termina a mitad de mes. No calculamos el prorrateo solo: cargá vos el alquiler que corresponde a los días del período y emití la cuota.",
  },
  variable_amount: {
    label: "Monto variable",
    title: "Falta cargar un monto variable",
    text: "Hay una línea (por ejemplo, las expensas) que cambia cada mes y todavía no tiene monto. Completala y emití la cuota.",
  },
  negative_total: {
    label: "Total negativo",
    title: "El total da negativo",
    text: "Los descuentos son mayores que los cargos. Corregí las líneas hasta que el total sea mayor a cero: una cuota así no se emite.",
  },
};

export const MESSAGES = {
  tabs: {
    label: "Secciones del contrato",
    summary: "Resumen",
    installments: "Cuotas",
    adjustments: "Ajustes",
  },
  list: {
    title: "Cuotas",
    loading: "Cargando las cuotas",
    emptyTitle: "Todavía no hay cuotas",
    emptyDraft:
      "Las cuotas se generan solas cuando el contrato está vigente, al empezar cada mes. Activá el contrato para empezar.",
    emptyActive:
      "La primera cuota se genera sola al empezar su mes. Si ya debería estar, revisá más tarde.",
    noResultsTitle: "No hay cuotas con ese estado",
    noResultsText: "Probá con otro filtro.",
    errorTitle: "No pudimos cargar las cuotas",
    errorText: "Tuvimos un problema al conectarnos. Probá de nuevo en unos segundos.",
    retry: "Reintentar",
    back: "Volver al contrato",
    filterLabel: "Estado de la cuota",
    allStatuses: "Todas",
    draftsHint: (n: number) =>
      n === 1
        ? "Hay 1 cuota en borrador: completala para poder emitirla."
        : `Hay ${n} cuotas en borrador: completalas para poder emitirlas.`,
    overdue: (days: number) => (days === 1 ? "Vencida hace 1 día" : `Vencida hace ${days} días`),
    columns: {
      period: "Período",
      dueDate: "Vence",
      total: "Total",
      balance: "Saldo",
      status: "Estado",
    },
    openDetail: (period: string) => `Ver la cuota de ${period}`,
    adjustmentsLink: "Ver los ajustes de este contrato",
  },
  detail: {
    title: (period: string) => `Cuota de ${period}`,
    loading: "Cargando la cuota",
    back: "Volver a las cuotas",
    errorTitle: "No pudimos cargar la cuota",
    errorText: "Tuvimos un problema al conectarnos. Probá de nuevo en unos segundos.",
    retry: "Reintentar",
    notFoundTitle: "No encontramos esa cuota",
    notFoundText: "Puede que se haya eliminado o que no pertenezca a tu inmobiliaria.",
    notFoundCta: "Volver a las cuotas",
    facts: {
      dueDate: "Vencimiento",
      total: "Total",
      totalProvisional: "Total provisorio",
      paid: "Cobrado",
      balance: "Saldo",
      issuedAt: "Emitida el",
      voidedAt: "Anulada el",
      lateFee: "Punitorios impagos",
    },
    lines: "Líneas de la cuota",
    noAmount: "Sin monto",
    discountNote: "Se resta del total",
    draftBanner:
      "Es un borrador: todavía no tiene efecto en la cuenta del inquilino ni del propietario. Al emitirla se registra la deuda.",
    voidNote: "Esta cuota está anulada y no suma deuda.",
    agentNote: "Emitir o descartar una cuota lo hace el dueño o un administrador.",
  },
  editor: {
    title: "Editar las líneas",
    intro:
      "Completá los montos que faltan. Los descuentos se cargan en positivo y se restan del total.",
    description: "Descripción",
    kind: "Tipo",
    amount: "Monto",
    amountHint: (currency: string) => `En ${currency}, por ejemplo 150000,50`,
    discountHint: "Se resta del total",
    addLine: "Agregar una línea",
    removeLine: (n: number) => `Quitar la línea ${n}`,
    lineLabel: (n: number) => `Línea ${n}`,
    total: "Total de la cuota",
    totalNegative: "El total no puede ser negativo.",
    maxLines: "Una cuota no puede tener más de 50 líneas.",
    save: "Guardar las líneas",
    saving: "Guardando…",
    saved: "Guardamos las líneas. El total quedó actualizado.",
    amountRequired: "Cargá el monto",
    amountInvalid:
      "El monto no es válido. Escribilo con coma para los decimales, por ejemplo 150000,50",
    amountPositive: "El monto debe ser mayor a cero",
    descriptionRequired: "Escribí una descripción",
    descriptionTooLong: "La descripción es demasiado larga",
    noLines: "La cuota necesita al menos una línea.",
    invalid: "Revisá los datos ingresados.",
  },
  issue: {
    button: "Emitir cuota",
    title: "¿Emitir esta cuota?",
    text: (total: string) =>
      `Se registra la deuda del inquilino por ${total} y se acredita a los propietarios. Después ya no se pueden editar las líneas.`,
    confirm: "Emitir cuota",
    done: "Emitimos la cuota. Ya figura en la cuenta del inquilino.",
    hasMissing: "Completá los montos que faltan y guardalos para poder emitirla.",
    notPositive:
      "El total tiene que ser mayor a cero para emitirla. Revisá los descuentos de las líneas.",
    openAdjustment: "Resolver los ajustes del contrato",
  },
  discard: {
    button: "Descartar borrador",
    title: "¿Descartar este borrador?",
    text: "La cuota queda anulada y no suma deuda. Como todavía no se emitió, no hay nada que revertir en la cuenta. En la próxima generación automática, el período se vuelve a crear como borrador con los datos actuales del contrato.",
    confirm: "Descartar borrador",
    done: "Descartamos el borrador.",
  },
  notice: { dismiss: "Cerrar aviso" },
  voidIssued: {
    button: "Anular cuota",
    title: "Anular la cuota",
    warning:
      "La anulación compensa el asiento de la deuda del inquilino y el crédito de los propietarios. No se puede deshacer: si hace falta, se genera una cuota nueva. Solo se puede anular una cuota sin cobros.",
    reason: "Motivo",
    chooseReason: "Elegí el motivo",
    reasonRequired: "Elegí el motivo de la anulación.",
    submit: "Anular cuota",
    working: "Anulando…",
    cancel: "Cancelar",
    done: "Anulamos la cuota. La deuda quedó compensada en la cuenta del inquilino.",
  },
  failures: {
    notDraft:
      "La cuota ya no está en borrador (otra persona la emitió o la descartó). Actualizá la página.",
    adjustmentOrder:
      "El contrato tiene un ajuste de alquiler sin resolver en este período o en uno anterior. Resolvelo y después emití la cuota.",
    hasPayments:
      "La cuota ya tiene cobros: no se puede anular ni descartar. Si fue un error, revertí primero el cobro desde Cobranzas.",
    alreadyVoided: "Esta cuota ya estaba anulada. Actualizá la pantalla.",
  },
} as const;

const CODE_TEXTS: Record<string, string> = {
  INVALID_TRANSITION: MESSAGES.failures.notDraft,
  ADJUSTMENT_ORDER: MESSAGES.failures.adjustmentOrder,
  INSTALLMENT_HAS_PAYMENTS: MESSAGES.failures.hasPayments,
  ALREADY_REVERSED: MESSAGES.failures.alreadyVoided,
};

/** Texto para el usuario de un fallo de la API: primero el código de dominio, después el tipo de fallo. */
export function failureText(
  kind: CallFailureKind,
  code: string | undefined,
  apiMessage: string,
): string {
  if (code !== undefined && CODE_TEXTS[code]) return CODE_TEXTS[code];
  return sharedFailureText(kind, code, apiMessage);
}
