import type {
  SettlementLineKind,
  SettlementStatus,
  SettlementWarningCode,
} from "@smartprop/shared";
import type { CallFailureKind } from "@/lib/api/server/action-call";
import { failureText as sharedFailureText } from "@/modules/management/shared/messages";

/** Textos de interfaz de las liquidaciones a propietarios (G8, L18). */

export type SettlementOperation =
  "create" | "exclude" | "issue" | "pay" | "void" | "reverse" | "resend" | "pdf";

export const SETTLEMENT_STATUS_LABELS: Record<SettlementStatus, string> = {
  draft: "Borrador",
  issued: "Emitida",
  paid: "Pagada",
  void: "Anulada",
};

export const SETTLEMENT_STATUS_TONES: Record<
  SettlementStatus,
  "neutral" | "ok" | "warn" | "err" | "muted"
> = {
  draft: "muted",
  issued: "neutral",
  paid: "ok",
  void: "err",
};

export const LINE_KIND_LABELS: Record<SettlementLineKind, string> = {
  collection: "Cobro",
  late_fee: "Punitorios",
  fee: "Honorarios",
  expense: "Gasto",
  carryover: "Arrastre",
  reversal: "Reversa de cobro",
};

export const WARNING_TEXTS: Record<SettlementWarningCode, string> = {
  owner_without_email:
    "El propietario no tiene email cargado: al emitir no se le envía la liquidación y el PDF se entrega a mano.",
  owner_without_cbu:
    "El propietario no tiene CBU cargado: el pago se hace por otro medio y se registra igual.",
};

/** Errores de la API con texto propio (se decide por el código, nunca por el texto de la API). */
const CODE_TEXTS: Record<string, string> = {
  NOTHING_TO_LIQUIDATE:
    "No hay cobros ni gastos para liquidar a esa fecha de corte. Probá con otra fecha o revisá lo pendiente.",
  SETTLEMENT_ITEMS_TAKEN:
    "Algunos ítems ya los tomó otra liquidación. Actualizá la pantalla: el borrador se recalcula sin ellos.",
  SETTLEMENT_NOT_PAYABLE:
    "El saldo que se le debe al propietario no alcanza para pagar esta liquidación. Revisá su cuenta corriente.",
  INSUFFICIENT_THIRD_PARTY_FUNDS:
    "La caja no tiene fondos de terceros suficientes para este pago. Cargá o traspasá fondos, o elegí otra caja.",
  CURRENCY_MISMATCH:
    "La caja es de otra moneda que la liquidación. Elegí una caja de la misma moneda.",
  CASH_ACCOUNT_CUSTODY_INVALID:
    "El pago al propietario sale de fondos de terceros: elegí una caja de terceros.",
  BACKDATE_NOT_ALLOWED:
    "La fecha de pago no es válida: no puede ser futura ni de hace más de 62 días.",
  IDEMPOTENCY_CONFLICT:
    "Ya enviamos otro pago distinto con esta misma clave. Cerrá la ventana, abrila de nuevo y reintentá.",
  ALREADY_REVERSED: "El pago de esta liquidación ya estaba revertido. Actualizá la pantalla.",
  ACCOUNT_INACTIVE: "La caja elegida está inactiva. Elegí otra.",
  FORBIDDEN: "No tenés permiso para hacer esto. La decisión es de tu inmobiliaria.",
};

/** El 409 `INVALID_TRANSITION` y el 422 sin código significan cosas distintas según qué se intentaba (O-59, O-60). */
const OPERATION_TEXTS: Partial<
  Record<SettlementOperation, Partial<Record<CallFailureKind, string>>>
> = {
  reverse: {
    conflict:
      "No se puede revertir este pago: el resultado negativo de la liquidación ya se arrastró a otra, y se contaría dos veces. Anulá primero la liquidación que lo arrastró.",
  },
  resend: {
    validation:
      "El propietario no tiene email cargado, así que no hay a dónde reenviar. Cargalo en su ficha o entregá el PDF a mano.",
    conflict: "Solo se puede reenviar una liquidación emitida. Actualizá la pantalla.",
  },
  pdf: { conflict: "El PDF se genera al emitir: un borrador todavía no lo tiene." },
  exclude: { conflict: "Solo un borrador admite cambiar los ítems. Actualizá la pantalla." },
  issue: {
    conflict: "La liquidación cambió de estado y ya no se puede emitir. Actualizá la pantalla.",
  },
  pay: {
    conflict: "La liquidación cambió de estado y ya no se puede pagar. Actualizá la pantalla.",
  },
  void: {
    conflict: "La liquidación cambió de estado y ya no se puede anular. Actualizá la pantalla.",
  },
};

/** Texto para el usuario de un fallo de la API. */
export function failureText(
  kind: CallFailureKind,
  code: string | undefined,
  apiMessage: string,
  operation?: SettlementOperation,
): string {
  if (code !== undefined && CODE_TEXTS[code]) return CODE_TEXTS[code];
  const own = operation ? OPERATION_TEXTS[operation]?.[kind] : undefined;
  if (own) return own;
  return sharedFailureText(kind, code, apiMessage);
}

/** Un fallo que se puede reintentar tal cual (red, límite de uso): se conserva la clave del intento. */
export function isRetryable(kind: CallFailureKind): boolean {
  return kind === "unavailable" || kind === "unknown" || kind === "rate_limited";
}

export const SETTLEMENT_MESSAGES = {
  list: {
    title: "Liquidaciones",
    subtitle:
      "Lo que se le rinde a cada propietario: cobros menos honorarios y gastos, con el arrastre de saldos negativos.",
    newButton: "Nueva liquidación",
    filterLabel: "Estado de la liquidación",
    allStatuses: "Todas",
    byOwner: "Filtrada por un propietario.",
    clearOwner: "Ver todas",
    emptyTitle: "Todavía no hay liquidaciones",
    emptyText:
      "Cuando cobres alquileres de un propietario, creá su liquidación desde «Nueva liquidación».",
    noResultsTitle: "No hay liquidaciones con ese filtro",
    noResultsText: "Probá con otro estado.",
    errorTitle: "No pudimos cargar las liquidaciones",
    errorText: "Tuvimos un problema al conectarnos. Probá de nuevo en unos segundos.",
    retry: "Reintentar",
    loading: "Cargando liquidaciones",
    columns: {
      number: "Liquidación",
      owner: "Propietario",
      cutoff: "Corte",
      net: "Neto",
      status: "Estado",
      email: "Email",
    },
    openDetail: (label: string, owner: string) => `Ver ${label} de ${owner}`,
    emailSent: "Enviado",
    emailPending: "Sin enviar",
  },
  create: {
    title: "Nueva liquidación",
    back: "Liquidaciones",
    intro:
      "Elegí el propietario, la moneda y la fecha de corte. Mirá lo pendiente y creá el borrador: todavía no se emite ni se paga.",
    owner: "Propietario",
    chooseOwner: "Elegí un propietario",
    ownersUnavailable:
      "No pudimos cargar la lista de propietarios. Probá de nuevo en unos segundos.",
    noOwners: "Todavía no hay personas con rol propietario. Cargalas desde Personas.",
    currency: "Moneda",
    cutoff: "Fecha de corte",
    cutoffHint: "Entran los cobros y gastos hasta ese día, inclusive.",
    show: "Ver lo pendiente",
    pendingTitle: "Pendiente de liquidar",
    estimatedNet: "Neto estimado",
    payableBalance: "Saldo a favor del propietario",
    feesToWithdraw: "Honorarios por retirar",
    paymentsTitle: "Cobros sin liquidar",
    expensesTitle: "Gastos sin liquidar",
    carryoversTitle: "Arrastre de liquidaciones anteriores",
    carryoverText: (label: string) => `Resultado negativo de ${label}`,
    outsideCutoff: "Fuera de la fecha de corte",
    columns: {
      date: "Fecha",
      property: "Inmueble",
      gross: "Bruto",
      lateFee: "Punitorios",
      fee: "Honorarios",
      net: "Neto",
      description: "Detalle",
      amount: "Importe",
    },
    contractOf: (n: number) => `Contrato N.º ${n}`,
    nothingPendingTitle: "No hay nada pendiente",
    nothingPendingText: "Este propietario no tiene cobros ni gastos sin liquidar en esa moneda.",
    existingDraft: "Ya hay un borrador abierto para este propietario y esta moneda.",
    openDraft: "Seguir con el borrador",
    submit: "Crear borrador",
    working: "Creando…",
    errorTitle: "No pudimos cargar lo pendiente",
    errorText: "Tuvimos un problema al conectarnos. Probá de nuevo en unos segundos.",
    ownerNotFound: "No encontramos al propietario o no es de tu inmobiliaria.",
    invalidFilter: "Revisá la fecha de corte: tiene que ser un día válido.",
    loading: "Cargando lo pendiente",
  },
  detail: {
    back: "Liquidaciones",
    notFoundCta: "Volver a las liquidaciones",
    loading: "Cargando la liquidación",
    owner: "Propietario",
    currency: "Moneda",
    cutoff: "Fecha de corte",
    issuedOn: "Emitida el",
    paidOn: "Pagada el",
    paidCash: "Caja de pago",
    paymentReference: "Referencia del pago",
    emailedAt: "Email enviado",
    emailNotSent: "Todavía no se envió",
    statusLabel: "Estado",
    voidedMark: "ANULADA",
    voidedText:
      "Esta liquidación fue anulada: los cobros y gastos que tenía vuelven a quedar pendientes de liquidar.",
    legend: "Liquidación de uso interno, no es un comprobante fiscal",
    linesTitle: "Detalle por inmueble",
    noProperty: "Arrastre y otros conceptos",
    lineColumns: { concept: "Concepto", period: "Período", amount: "Importe" },
    subtotal: "Subtotal",
    totalsTitle: "Totales",
    totals: {
      gross: "Cobros",
      lateFee: "Punitorios",
      fee: "Honorarios",
      expense: "Gastos",
      carryover: "Arrastre",
      net: "Neto a pagar",
    },
    netPositive: "Se le transfiere al propietario.",
    netZero: "El neto es cero: se cierra sin transferencia.",
    netNegative:
      "El neto es negativo: el propietario le debe a la inmobiliaria. Se cierra sin transferencia y el saldo se arrastra a la próxima liquidación.",
    carriedInto: (label: string) => `El resultado negativo ya se arrastró a ${label}.`,
    previewNote: "Vista previa: los importes se recalculan al emitir y quedan fijos.",
    emptyLines: "No quedaron ítems en esta liquidación. Incluí alguno para poder emitirla.",
  },
  exclusions: {
    title: "Ítems de la liquidación",
    intro:
      "Podés dejar ítems para la próxima liquidación. El arrastre no se puede excluir: es una deuda del propietario.",
    includedTitle: "Incluidos",
    excludedTitle: "Dejados para la próxima",
    leave: (label: string) => `Dejar para la próxima: ${label}`,
    bring: (label: string) => `Incluir de nuevo: ${label}`,
    apply: "Aplicar cambios",
    applying: "Aplicando…",
    reset: "Descartar cambios",
    pendingChanges: (n: number) => (n === 1 ? "1 cambio sin aplicar" : `${n} cambios sin aplicar`),
    done: "Listo: el borrador se recalculó con los ítems elegidos.",
    noneExcluded: "No dejaste ningún ítem para después.",
  },
  issue: {
    open: "Emitir liquidación",
    title: "Emitir la liquidación",
    text: (net: string) =>
      `Al emitir se asigna el número, se genera el PDF y los importes quedan fijos (neto ${net}). Si el propietario tiene email, se le envía.`,
    textNoEmail: "El propietario no tiene email: no se le envía nada y el PDF se entrega a mano.",
    confirm: "Emitir",
    cancel: "Cancelar",
    working: "Emitiendo…",
    done: (label: string) => `${label} emitida. El PDF ya está disponible.`,
  },
  pay: {
    open: "Registrar pago",
    openClose: "Cerrar sin transferencia",
    title: "Pagar la liquidación",
    titleClose: "Cerrar la liquidación",
    transferText: (net: string) =>
      `Se transfiere ${net} al propietario desde una caja de fondos de terceros.`,
    closeText:
      "El neto no es positivo: no sale plata de ninguna caja. La liquidación se cierra y, si el neto es negativo, el saldo se arrastra a la próxima.",
    cash: "Caja de pago",
    chooseCash: "Elegí la caja",
    cashRequired: "Elegí la caja desde la que se paga.",
    cashHint: "Solo cajas de fondos de terceros, activas y de la misma moneda.",
    cashOption: (name: string, balance: string) => `${name} · ${balance}`,
    noCash:
      "No hay cajas de fondos de terceros activas en esta moneda. Cargá una en Caja y bancos.",
    cashUnavailable: "No pudimos cargar las cajas. Cerrá la ventana y probá de nuevo.",
    paidOn: "Fecha de pago",
    paidOnHint: "No puede ser futura ni de hace más de 62 días.",
    paidOnInvalid: "Ingresá una fecha válida.",
    paidOnFuture: "La fecha de pago no puede ser futura.",
    reference: "Referencia",
    referenceHint: "Opcional. Número de transferencia o comprobante; sin datos personales.",
    referenceTooLong: (max: number) => `La referencia no puede superar los ${max} caracteres.`,
    submit: "Registrar pago",
    submitClose: "Cerrar liquidación",
    working: "Registrando…",
    cancel: "Cancelar",
    unconfirmed:
      "No recibimos la respuesta. Puede que el pago ya se haya registrado: tocá de nuevo para confirmarlo, no se duplica.",
    retryNote: "Podés reintentar: no se duplica el pago.",
    done: "Pago registrado: la liquidación quedó pagada.",
    doneClose: "Liquidación cerrada sin transferencia.",
  },
  void: {
    open: "Anular liquidación",
    title: "Anular la liquidación",
    text: "Los cobros y gastos vuelven a quedar pendientes de liquidar. Una liquidación emitida conserva su número y el PDF queda marcado como anulado. No se puede deshacer.",
    confirm: "Anular",
    cancel: "Cancelar",
    working: "Anulando…",
    done: "Liquidación anulada.",
  },
  reverse: {
    open: "Revertir el pago",
    title: "Revertir el pago",
    warning:
      "La liquidación vuelve a quedar emitida y el movimiento de la caja se compensa. Después se puede registrar un pago nuevo.",
    reason: "Motivo",
    chooseReason: "Elegí el motivo",
    reasonRequired: "Elegí el motivo de la reversa.",
    submit: "Revertir pago",
    working: "Revirtiendo…",
    cancel: "Cancelar",
    done: "Pago revertido: la liquidación volvió a quedar emitida.",
    blockedCarried: (label: string) =>
      `No se puede revertir el pago: el resultado negativo ya se arrastró a ${label} y se contaría dos veces.`,
  },
  resend: {
    open: "Reenviar email",
    working: "Reenviando…",
    done: "El reenvío quedó en cola: el propietario lo va a recibir en unos minutos.",
  },
  pdf: {
    open: "Descargar PDF",
    opening: "Abriendo…",
    /** El nombre accesible empieza con el texto visible y agrega el número (WCAG 2.5.3). */
    openFor: (label: string) => `Descargar PDF de ${label}`,
    unavailable: "No pudimos abrir el PDF. Probá de nuevo.",
  },
} as const;
