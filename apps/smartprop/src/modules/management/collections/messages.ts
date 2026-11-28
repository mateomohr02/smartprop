import type {
  LeasePaymentStatus,
  PaymentMethod,
  ReversalReasonCode,
  PaymentRuleErrorCode,
} from "@smartprop/shared";
import type { CallFailureKind } from "@/lib/api/server/action-call";
import { failureText as leaseFailureText, isRetryable } from "@/modules/management/leases/messages";

/** Textos de interfaz de las cobranzas (G6) y de la pestaña «Cobros» del contrato (G5). */

export { isRetryable };

export const METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: "Efectivo",
  bank_transfer: "Transferencia",
  check: "Cheque",
  other: "Otro medio",
};

export const PAYMENT_STATUS_LABELS: Record<LeasePaymentStatus, string> = {
  posted: "Vigente",
  reversed: "Revertido",
};

export const PAYMENT_STATUS_TONES = {
  posted: "ok",
  reversed: "muted",
} as const satisfies Record<LeasePaymentStatus, string>;

export const REVERSAL_REASON_LABELS: Record<ReversalReasonCode, string> = {
  wrong_amount: "El monto estaba mal",
  wrong_account: "Se cargó en otra caja",
  wrong_contract: "Era de otro contrato",
  duplicate: "Se cargó dos veces",
  entered_in_error: "Se cargó por error",
  other: "Otro motivo",
};

/** Errores de la API con texto propio (se decide por el codigo, nunca por el texto de la API). */
const CODE_TEXTS: Record<string, string> = {
  PAYMENT_EXCEEDS_DEBT:
    "El monto supera la deuda más los punitorios. No se admiten pagos adelantados: bajá el monto.",
  NOTHING_TO_ALLOCATE: "El contrato no tiene deuda a esa fecha: no hay nada para cobrar.",
  CURRENCY_MISMATCH:
    "La caja es de otra moneda que el contrato. Elegí una caja de la misma moneda.",
  CASH_ACCOUNT_CUSTODY_INVALID:
    "El alquiler cobrado es plata de los propietarios: elegí una caja de fondos de terceros.",
  BACKDATE_NOT_ALLOWED:
    "La fecha no es válida: no puede ser futura, anterior al último cobro de la cuota ni de hace más de 62 días.",
  IDEMPOTENCY_CONFLICT:
    "Ya enviamos otro cobro distinto con esta misma clave. Volvé a la pantalla de cobro y reintentá.",
  ALREADY_REVERSED: "Este cobro ya estaba revertido. Actualizá la pantalla.",
  IN_ISSUED_SETTLEMENT:
    "Este cobro ya está incluido en una liquidación emitida. Anulá la liquidación antes de revertirlo.",
  FORBIDDEN: "No tenés permiso para hacer esto. La decisión es de tu inmobiliaria.",
};

/** Texto para el usuario de un fallo de la API. */
export function failureText(
  kind: CallFailureKind,
  code: string | undefined,
  apiMessage: string,
): string {
  if (code !== undefined && CODE_TEXTS[code]) return CODE_TEXTS[code];
  return leaseFailureText(kind, code, apiMessage);
}

/** Error de las reglas del cobro calculadas en el cliente (vista previa), antes de enviar. */
export const RULE_TEXTS: Record<PaymentRuleErrorCode | "INVALID_INPUT", string> = {
  PAYMENT_EXCEEDS_DEBT: "El monto supera la deuda más los punitorios a esa fecha.",
  NOTHING_TO_ALLOCATE: "El contrato no tiene deuda a esa fecha.",
  BACKDATE_NOT_ALLOWED:
    "La fecha es anterior al último cobro de una cuota o más antigua de lo permitido.",
  CURRENCY_MISMATCH: "La caja es de otra moneda que el contrato.",
  INVALID_INPUT: "Revisá el monto y la fecha.",
};

export const COLLECTION_MESSAGES = {
  tabs: { payments: "Cobros" },
  list: {
    title: "Cobranzas",
    subtitle: "Cobros registrados de los alquileres, con su recibo.",
    newButton: "Registrar cobro",
    filterLabel: "Estado del cobro",
    allStatuses: "Todos",
    loading: "Cargando cobranzas…",
    emptyTitle: "Todavía no registraste cobros",
    emptyText: "Cuando cobres una cuota, el cobro y su recibo aparecen acá.",
    noResultsTitle: "No hay cobros con ese filtro",
    noResultsText: "Probá con otro estado.",
    errorTitle: "No pudimos cargar los cobros",
    errorText: "Probá de nuevo en unos minutos.",
    retry: "Reintentar",
    agentBlockedTitle: "Tu inmobiliaria no habilitó a los agentes para cobrar",
    agentBlockedText:
      "El dueño puede activarlo en la configuración de la gestión. Mientras tanto, pedile el cobro a un administrador.",
    columns: {
      date: "Fecha",
      contract: "Contrato",
      amount: "Monto",
      method: "Medio",
      receipt: "Recibo",
      status: "Estado",
    },
    openDetail: (receivedOn: string, contract: number) =>
      `Ver el cobro del ${receivedOn} del contrato ${contract}`,
  },
  contractTab: {
    title: "Cobros del contrato",
    debtTitle: "Deuda a hoy",
    noDebt: "Este contrato no tiene deuda a hoy.",
    paymentsTitle: "Cobros registrados",
    emptyPayments: "Este contrato todavía no tiene cobros.",
    register: "Registrar cobro",
    draftNote: "Primero activá el contrato: un borrador no se cobra.",
  },
  debt: {
    caption: "Cuotas con deuda",
    columns: {
      period: "Período",
      dueDate: "Vencimiento",
      status: "Estado",
      capital: "Capital",
      lateFee: "Punitorios",
      total: "Total",
    },
    overdue: (days: number) => (days === 1 ? "Vencida hace 1 día" : `Vencida hace ${days} días`),
    upcoming: "Por vencer",
    partial: "Cobro parcial",
    totals: "Total a la fecha",
    asOf: (day: string) => `Deuda al ${day}`,
    capitalTotal: "Capital",
    lateFeeTotal: "Punitorios estimados",
    grandTotal: "Total",
  },
  picker: {
    title: "Registrar cobro",
    label: "Contrato",
    choose: "Elegí el contrato",
    submit: "Continuar",
    option: (number: number, property: string, lessee: string) =>
      `N.º ${number} · ${property} · ${lessee}`,
    emptyTitle: "No hay contratos para cobrar",
    emptyText: "Para cobrar necesitás un contrato vigente. Cargalo desde Contratos.",
    emptyCta: "Ir a contratos",
    loadErrorTitle: "No pudimos cargar los contratos",
  },
  form: {
    title: "Registrar cobro",
    contract: (number: number, property: string, lessee: string) =>
      `Contrato N.º ${number} · ${property} · ${lessee}`,
    noDebtTitle: "No hay nada para cobrar",
    noDebtText:
      "Este contrato no tiene deuda a hoy. Cuando venza o se emita una cuota, aparece acá.",
    draftTitle: "El contrato todavía es un borrador",
    draftText: "Activalo para poder registrar cobros.",
    back: "Volver al contrato",
    receivedOn: "Fecha del cobro",
    receivedOnHint:
      "No puede ser futura. Solo el dueño puede cargar un cobro de hace más de 62 días.",
    amount: "Monto",
    amountHint: "Escribilo como lo cobraste, por ejemplo 150.000,50.",
    useTotal: "Cobrar toda la deuda",
    method: "Medio de pago",
    account: "Caja",
    accountHint: "Fondos de terceros, de la misma moneda que el contrato.",
    chooseAccount: "Elegí la caja",
    accountsUnavailable: "No pudimos leer las cajas. Probá de nuevo en unos minutos.",
    noAccounts:
      "No hay una caja de fondos de terceros en esta moneda para cobrar. Cargala desde Caja y volvé.",
    noCashBox:
      "Para cobrar en efectivo necesitás una caja de efectivo de fondos de terceros. Cargala desde Caja o elegí otro medio.",
    reference: "Referencia (opcional)",
    referenceHint: "Número de transferencia o de cheque. No escribas datos personales.",
    submit: "Revisar y cobrar",
    working: "Registrando…",
    unconfirmed:
      "No pudimos confirmar si el cobro se registró: se cortó la conexión antes de recibir la respuesta. Volvé a tocar «Registrar cobro»: es seguro, si ya se registró te devolvemos el mismo cobro y no se duplica. También lo podés buscar en Cobranzas.",
    retryNote: "Si cortamos la conexión, repetí el envío: no se duplica el cobro.",
    amountInvalid: "Escribí un monto válido, por ejemplo 150.000,50.",
    amountPositive: "El monto tiene que ser mayor a cero.",
    dateFuture: "La fecha del cobro no puede ser futura.",
    dateTooOld: "Solo el dueño puede cargar un cobro de hace más de 62 días.",
    amountExceeds: (total: string) =>
      `El monto supera la deuda más los punitorios a esa fecha (${total}). No se admiten pagos adelantados.`,
    nothingToAllocate: "El contrato no tiene deuda a esa fecha: no hay nada para cobrar.",
    dateBeforeLastPayment:
      "La fecha es anterior al último cobro de una cuota del contrato. Elegí una fecha posterior.",
    currencyMismatch:
      "La caja es de otra moneda que el contrato. Elegí una caja de la misma moneda.",
    custodyInvalid:
      "Elegí una caja de fondos de terceros: el alquiler cobrado es de los propietarios.",
    currencyOrCustody: "La caja tiene que ser de fondos de terceros y de la moneda del contrato.",
    accountRequired: "Elegí la caja donde entró el cobro.",
    accountMissing: "La caja elegida ya no está disponible.",
    cashNeedsCashBox:
      "Un cobro en efectivo entra a una caja de efectivo. Elegí otra caja u otro medio.",
    referenceTooLong: (max: number) => `La referencia no puede superar los ${max} caracteres.`,
  },
  preview: {
    title: "Así se imputa el cobro",
    empty: "Escribí el monto para ver a qué cuotas y líneas se imputa.",
    total: "Cobro",
    toCapital: "A capital",
    toLateFee: "A punitorios",
    lateFeeLine: "Punitorios",
    after: "Queda",
    installmentSettled: "Cuota pagada",
    installmentPartial: "Cuota con saldo",
    leftPending: (amount: string) => `Saldo ${amount}`,
    lateFeeLeft: (amount: string) => `Punitorios impagos ${amount}`,
    sameAsApi:
      "Es una estimación: al registrar, el servidor recalcula con la fecha exacta y puede variar por redondeo.",
  },
  confirm: {
    title: "¿Registrar este cobro?",
    text: (amount: string, date: string) =>
      `Vas a registrar un cobro de ${amount} con fecha ${date}. Se genera el recibo y no se puede editar: si te equivocás, se corrige con una reversa.`,
    confirm: "Registrar cobro",
    cancel: "Volver",
  },
  success: {
    title: "Cobro registrado",
    text: (amount: string) => `Registramos ${amount} y generamos el recibo.`,
    receipt: "Recibo",
    viewPdf: "Ver recibo (PDF)",
    openingPdf: "Abriendo…",
    detail: "Ver el cobro",
    another: "Registrar otro cobro",
    toContract: "Volver a los cobros del contrato",
  },
  detail: {
    back: "Cobranzas",
    loading: "Cargando el cobro…",
    title: (date: string) => `Cobro del ${date}`,
    notFoundTitle: "No encontramos este cobro",
    notFoundText: "Puede que no exista o que sea de otra inmobiliaria.",
    notFoundCta: "Volver a cobranzas",
    errorTitle: "No pudimos cargar el cobro",
    summary: "Resumen",
    contract: "Contrato",
    lessee: "Inquilino",
    account: "Caja",
    method: "Medio",
    reference: "Referencia",
    amount: "Monto",
    toCapital: "A capital",
    toLateFee: "A punitorios",
    lateFeeTo: "Punitorios a",
    receipt: "Recibo",
    voided: "ANULADO",
    voidedText: "Este cobro fue revertido: el recibo quedó anulado y conserva su número.",
    allocations: "Imputación",
    allocationColumns: { period: "Cuota", concept: "Concepto", amount: "Monto" },
    lateFeeConcept: "Punitorios",
    shares: "Reparto a propietarios",
    sharesColumns: {
      owner: "Propietario",
      gross: "Bruto",
      lateFee: "Punitorios",
      fee: "Honorarios",
      net: "Neto",
    },
    reversal: "Reversa",
    reversalReason: "Motivo",
    reversalNote: "Nota",
    reversedOn: "Revertido el",
  },
  receipt: {
    open: "Ver el recibo",
    opening: "Abriendo…",
    /** El nombre accesible empieza con el texto visible y agrega el numero (WCAG 2.5.3, `label-content-name-mismatch`). */
    openFor: (label: string) => `Ver el recibo ${label} en PDF`,
    unavailable: "No pudimos abrir el recibo. Probá de nuevo.",
  },
  reverse: {
    open: "Revertir cobro",
    title: "Revertir el cobro",
    warning:
      "La reversa devuelve las cuotas a su estado anterior, anula el recibo y compensa el asiento. No se puede deshacer: para corregirlo se carga un cobro nuevo.",
    reason: "Motivo",
    chooseReason: "Elegí el motivo",
    reasonRequired: "Elegí el motivo de la reversa.",
    note: "Nota (opcional)",
    noteHint: (used: number, max: number) =>
      `${used} de ${max} caracteres. No escribas datos personales.`,
    noteTooLong: (max: number) => `La nota no puede superar los ${max} caracteres.`,
    submit: "Revertir cobro",
    working: "Revirtiendo…",
    cancel: "Cancelar",
    done: "Cobro revertido. El recibo quedó anulado.",
  },
} as const;
