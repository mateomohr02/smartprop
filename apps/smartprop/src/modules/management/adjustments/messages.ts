import type {
  AdjustmentNoticeStatus,
  AdjustmentSkipReason,
  AdjustmentSource,
  AdjustmentStatus,
  IndexSeries,
} from "@smartprop/shared";
import type { CallFailureKind } from "@/lib/api/server/action-call";
import { failureText as sharedFailureText } from "@/modules/management/shared/messages";

/** Textos de interfaz de los ajustes de alquiler (G7). */

export const STATUS_LABELS: Record<AdjustmentStatus, string> = {
  pending_index: "Esperando el índice",
  proposed: "Propuesto",
  applied: "Aplicado",
  skipped: "Omitido",
  reverted: "Revertido",
};

export const STATUS_TONES = {
  pending_index: "warn",
  proposed: "neutral",
  applied: "ok",
  skipped: "muted",
  reverted: "muted",
} as const satisfies Record<AdjustmentStatus, string>;

export const SOURCE_LABELS: Record<AdjustmentSource, string> = {
  index: "Por índice",
  manual: "Monto manual",
};

export const SKIP_REASON_LABELS: Record<AdjustmentSkipReason, string> = {
  agreed_no_adjustment: "Se acordó no ajustar este período",
  contract_ending: "El contrato está por terminar",
  other: "Otro motivo",
};

export const SERIES_LABELS: Record<IndexSeries, string> = {
  icl: "ICL (BCRA)",
  ipc: "IPC (INDEC)",
};

export const NOTICE_TEXTS: Record<AdjustmentNoticeStatus, string> = {
  queued: "Le avisamos al inquilino por email: el envío quedó en cola y sale en unos minutos.",
  disabled:
    "Este contrato no avisa al inquilino de los ajustes: no se envió ningún email. Si querés avisarle, hacelo por otro medio.",
  no_email:
    "El inquilino no tiene un email cargado, así que no pudimos avisarle. Avisale por otro medio o cargá su email en su ficha.",
};

export const MESSAGES = {
  list: {
    title: "Ajustes de alquiler",
    intro:
      "Cuando se acerca un aumento por índice, lo calculamos y lo dejamos acá para que lo confirmes: la cuota de ese período no se emite hasta que lo resuelvas.",
    loading: "Cargando los ajustes",
    filterLabel: "Estado del ajuste",
    all: "Todos",
    filteredByLease: "Mostrando solo los ajustes de un contrato.",
    clearLease: "Ver los ajustes de todos los contratos",
    emptyTitle: "Todavía no hay ajustes",
    emptyText:
      "Se crean solos para los contratos con ajuste por índice, unos días antes de que empiece el período del aumento.",
    noResultsTitle: "No hay ajustes con ese estado",
    noResultsText: "Probá con otro filtro.",
    errorTitle: "No pudimos cargar los ajustes",
    errorText: "Tuvimos un problema al conectarnos. Probá de nuevo en unos segundos.",
    retry: "Reintentar",
    blocks: "Frena la cuota",
    blocksHint: "La cuota de este período no se emite hasta resolver el ajuste.",
    open: (address: string) => `Ver el ajuste de ${address}`,
    columns: {
      property: "Inmueble",
      lessee: "Inquilino",
      period: "Desde",
      amount: "Alquiler",
      status: "Estado",
    },
    noNewAmount: "Pendiente de calcular",
  },
  detail: {
    title: "Ajuste de alquiler",
    loading: "Cargando el ajuste",
    back: "Volver a los ajustes",
    errorTitle: "No pudimos cargar el ajuste",
    errorText: "Tuvimos un problema al conectarnos. Probá de nuevo en unos segundos.",
    retry: "Reintentar",
    notFoundTitle: "No encontramos ese ajuste",
    notFoundText: "Puede que se haya eliminado o que no pertenezca a tu inmobiliaria.",
    notFoundCta: "Volver a los ajustes",
    contract: "Ver el contrato",
    installments: "Ver las cuotas del contrato",
    previewTitle: "Vista previa",
    previewTitleDone: "Cómo se calculó",
    window: "Ventana del índice",
    startLevel: "Nivel inicial",
    endLevel: "Nivel final",
    notAvailable: "No disponible",
    factor: "Factor (final ÷ inicial)",
    variation: "Variación",
    previousAmount: "Alquiler actual",
    newAmount: "Alquiler nuevo",
    difference: "Diferencia",
    effectivePeriod: "Rige desde",
    source: "Cómo se fijó",
    note: "Nota",
    skipReason: "Motivo",
    noticeTitle: "Aviso al inquilino",
    blocksBanner:
      "La cuota de este período espera este ajuste: mientras no lo resuelvas, no se emite y queda una alerta crítica.",
    pendingBannerTitle: "Falta un valor del índice",
    pendingBannerText:
      "No inventamos valores: apenas se cargue el dato, este ajuste pasa a «propuesto» con su vista previa. Mientras tanto podés cargar el monto a mano o omitirlo.",
    missingValue: (series: string, date: string) => `${series} del ${date}`,
    decreaseTitle: "Este ajuste baja el alquiler",
    decreaseText:
      "El índice bajó o el monto nuevo es menor que el actual. Para aplicarlo vas a tener que confirmarlo de forma explícita.",
    proposedHint:
      "Revisá los valores. Al confirmar, el alquiler nuevo rige desde ese período y la cuota se emite con ese monto.",
  },
  actions: {
    apply: "Aplicar ajuste",
    manual: "Cargar monto manual",
    skip: "Omitir ajuste",
    revert: "Revertir ajuste",
    cancel: "Cancelar",
    working: "Guardando…",
  },
  applyDialog: {
    title: "¿Aplicar este ajuste?",
    text: (previous: string, next: string, period: string) =>
      `El alquiler pasa de ${previous} a ${next} desde ${period}. La cuota de ese período se emite con el monto nuevo.`,
    confirm: "Aplicar ajuste",
    confirmDecrease: "Aplicar la baja",
    acknowledge: "Entiendo que este ajuste baja el alquiler y quiero aplicarlo igual",
    needAcknowledge: "Marcá la casilla para confirmar que querés aplicar la baja.",
    done: (next: string) => `Aplicamos el ajuste: el alquiler nuevo es ${next}.`,
  },
  manualDialog: {
    title: "Cargar el monto a mano",
    intro:
      "Usalo para contratos escalonados o acuerdos con el inquilino. Queda registrado con tu nota y no usa el índice.",
    amount: "Alquiler nuevo",
    amountHint: (currency: string) => `En ${currency}, por ejemplo 480000,50`,
    note: "Nota",
    noteHint: "Hasta 140 caracteres. No escribas datos personales.",
    noteCount: (n: number, max: number) => `${n} de ${max}`,
    acknowledge: "Entiendo que el monto nuevo es menor al actual y quiero aplicarlo igual",
    decreaseWarning: "El monto nuevo es menor al alquiler actual: es una baja.",
    sameWarning: "El monto nuevo es igual al actual.",
    submit: "Aplicar monto manual",
    amountRequired: "Cargá el monto nuevo",
    amountInvalid:
      "El monto no es válido. Escribilo con coma para los decimales, por ejemplo 480000,50",
    amountPositive: "El monto debe ser mayor a cero",
    noteRequired: "Escribí una nota para dejar constancia",
    noteTooLong: (max: number) => `La nota no puede superar los ${max} caracteres`,
    done: (next: string) => `Aplicamos el monto manual: el alquiler nuevo es ${next}.`,
  },
  skipDialog: {
    title: "¿Omitir este ajuste?",
    intro:
      "El alquiler no cambia y la cuota de ese período se genera con el monto actual. Queda registrado el motivo.",
    reason: "Motivo",
    note: "Nota (opcional)",
    submit: "Omitir ajuste",
    done: "Omitimos el ajuste: el alquiler no cambia y la cuota se genera con el monto actual.",
  },
  revertDialog: {
    title: "¿Revertir este ajuste?",
    text: (previous: string) =>
      `El alquiler vuelve a ${previous}. Solo se puede si la cuota de ese período todavía no se emitió.`,
    confirm: "Revertir ajuste",
    done: (previous: string) => `Revertimos el ajuste: el alquiler volvió a ${previous}.`,
  },
  failures: {
    indexMissing:
      "Todavía falta un valor del índice para calcular el ajuste. Esperá a que se cargue o ingresá un monto manual.",
    indexChanged:
      "El índice cambió desde que viste la vista previa. Actualizamos los valores: revisalos y confirmá de nuevo.",
    order: "Hay otro ajuste de este contrato que tiene que resolverse antes que este.",
    periodIssued:
      "La cuota de ese período ya se emitió. Hay que anularla antes de cambiar el ajuste.",
    resolved: "Otra persona ya resolvió este ajuste. Actualizamos la pantalla.",
    acknowledge: "Este ajuste baja el alquiler: confirmá de forma explícita que querés aplicarlo.",
  },
} as const;

/** Texto para el usuario de un fallo de la API: primero el código de dominio, después el tipo de fallo. */
export function failureText(
  kind: CallFailureKind,
  code: string | undefined,
  apiMessage: string,
  fieldNames: readonly string[] = [],
): string {
  const f = MESSAGES.failures;
  switch (code) {
    case "INDEX_MISSING":
      return f.indexMissing;
    case "INDEX_CHANGED":
      return f.indexChanged;
    case "ADJUSTMENT_PERIOD_ISSUED":
      return f.periodIssued;
    case "INVALID_TRANSITION":
      return f.resolved;
    // El orden tiene tres variantes (anterior sin resolver, posterior ya resuelto...): la API las explica en español.
    case "ADJUSTMENT_ORDER":
      return apiMessage || f.order;
    default:
      break;
  }
  if (kind === "validation" && fieldNames.includes("acknowledgeDecrease")) return f.acknowledge;
  return sharedFailureText(kind, code, apiMessage);
}

/** Fallos tras los que conviene volver a leer el ajuste (cambió el indice o lo resolvio otra persona). */
export function shouldRefresh(code: string | undefined): boolean {
  return code === "INDEX_CHANGED" || code === "INVALID_TRANSITION" || code === "INDEX_MISSING";
}
