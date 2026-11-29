import type {
  CashTransferKind,
  CashTransferStatus,
  CoverageLiabilityCode,
} from "@smartprop/shared";
import type { CallFailureKind } from "@/lib/api/server/action-call";
import { failureText as sharedFailureText } from "@/modules/management/shared/messages";

/** Textos de G10 · Caja y bancos (parte 2: traspasos, retiro de fondos propios y cobertura de terceros). */

export const TRANSFER_KIND_LABELS: Record<CashTransferKind, string> = {
  deposit: "Depósito en banco",
  between_accounts: "Entre cajas",
  own_funds_withdrawal: "Retiro de fondos propios",
};

export const TRANSFER_STATUS_LABELS: Record<CashTransferStatus, string> = {
  posted: "Vigente",
  reversed: "Revertido",
};

export const TRANSFER_STATUS_TONES = {
  posted: "ok",
  reversed: "muted",
} as const satisfies Record<CashTransferStatus, string>;

export const LIABILITY_LABELS: Record<CoverageLiabilityCode, string> = {
  "2.1": "Propietarios a pagar",
  "2.3": "Depósitos en garantía",
  "2.4": "Proveedores a pagar",
  "2.7": "Honorarios por retirar",
};

export const CASH_TABS = {
  label: "Secciones de caja y bancos",
  boxes: "Cajas",
  transfers: "Traspasos",
  coverage: "Cobertura de terceros",
} as const;

export const TRANSFER_MESSAGES = {
  list: {
    title: "Traspasos entre cajas",
    intro:
      "Mové plata entre tus cajas, depositá efectivo en el banco y, si sos el dueño, retirá tus honorarios y fondos propios.",
    loading: "Cargando traspasos",
    back: "Volver a Caja y bancos",
    newTransfer: "Nuevo traspaso",
    withdraw: "Retirar fondos propios",
    errorTitle: "No pudimos cargar los traspasos",
    emptyTitle: "Todavía no hiciste traspasos",
    emptyText: "Los depósitos, traspasos entre cajas y retiros de fondos propios aparecen acá.",
    noResultsTitle: "No hay traspasos en esas fechas",
    noResultsText: "Probá con otro rango o quitá el filtro.",
    filterLabel: "Filtrar por fecha",
    filterFrom: "Desde",
    filterTo: "Hasta",
    filterApply: "Filtrar",
    filterClear: "Quitar filtro",
    rangeInvalid: "La fecha «desde» no puede ser posterior a «hasta».",
    needTwoBoxes: "Para hacer un traspaso necesitás al menos dos cajas activas de la misma moneda.",
    ownerOnlyNote: "El retiro de fondos propios y la reversa de traspasos son solo del dueño.",
    columns: {
      date: "Fecha",
      kind: "Tipo",
      route: "Origen y destino",
      amount: "Monto",
      fees: "Honorarios",
      status: "Estado",
      actions: "Acciones",
    },
    route: (from: string, to: string) => `${from} → ${to}`,
    ownFunds: (amount: string) => `Fondos propios: ${amount}`,
    reverse: "Revertir",
    reverseOf: (date: string) => `Revertir el traspaso del ${date}`,
    reversedOn: (date: string) => `Revertido el ${date}`,
    created: "Traspaso registrado.",
    createdWithdrawal: "Retiro registrado. Los honorarios retirados ya figuran como ingreso.",
    createdWithdrawalMixed:
      "Retiro registrado. Los honorarios retirados ya figuran como ingreso; el resto son fondos propios que ya estaban reconocidos.",
    createdWithdrawalOwnFunds:
      "Retiro registrado. Eran fondos propios ya reconocidos (punitorios, intereses): no suman ingresos nuevos.",
    reversed: "Traspaso revertido.",
  },
  form: {
    transferTitle: "Nuevo traspaso",
    withdrawTitle: "Retirar fondos propios",
    withdrawIntro:
      "Pasá plata de una caja de terceros a una caja propia. Solo se puede retirar lo que queda después de cubrir lo que le debés a propietarios, inquilinos y proveedores.",
    kind: "Tipo de traspaso",
    from: "Caja de origen",
    to: "Caja de destino",
    chooseAccount: "Elegí una caja",
    amount: "Monto",
    amountHint: "En la moneda de las cajas. Por ejemplo, 150.000,50.",
    fees: "De los cuales, honorarios",
    feesHint:
      "La parte que corresponde a tus honorarios por retirar: pasa a ser ingreso de la inmobiliaria. El resto son fondos propios que ya estaban reconocidos (punitorios, intereses). Dejalo en cero si no retirás honorarios.",
    useFees: "Usar todos los honorarios por retirar",
    occurredOn: "Fecha",
    reference: "Referencia",
    referenceHint: "Opcional. Por ejemplo, el número de comprobante. No pongas datos personales.",
    submit: "Registrar traspaso",
    submitWithdraw: "Registrar retiro",
    working: "Enviando...",
    cancel: "Cancelar",
    retryNote: "Podés reintentar: si el traspaso ya se había registrado, no se duplica.",
    unconfirmed:
      "No recibimos la respuesta. Reintentá: si el traspaso ya se registró, no se duplica.",
    accountRequired: "Elegí la caja.",
    sameAccount: "La caja de origen y la de destino deben ser distintas.",
    amountInvalid: "Escribí un monto válido, por ejemplo 150.000,50.",
    amountPositive: "El monto tiene que ser mayor a cero.",
    feesInvalid: "Escribí un monto de honorarios válido.",
    feesExceed: "Los honorarios no pueden superar el monto del traspaso.",
    dateFuture: "La fecha no puede ser futura.",
    dateInvalid: "Elegí una fecha válida.",
    referenceTooLong: (max: number) => `La referencia no puede superar los ${max} caracteres.`,
    currencyMismatch: "Las dos cajas tienen que ser de la misma moneda.",
    custodyDeposit:
      "Un depósito va entre cajas del mismo tipo de fondos (los dos de terceros o los dos propios).",
    custodyBetween:
      "Un traspaso entre cajas tiene que ser entre cajas con el mismo tipo de fondos.",
    custodyWithdrawal: "El retiro va de una caja de terceros a una caja propia.",
    kindDeposit: "El depósito va de una caja de efectivo a una cuenta bancaria.",
    noCandidates: "No hay cajas activas que sirvan para este traspaso.",
    noWithdrawAccounts:
      "Para retirar necesitás una caja de terceros y una caja propia activas en la misma moneda.",
    balance: (amount: string) => `Saldo: ${amount}`,
  },
  withdrawAdvice: {
    title: (currency: string) => `Lo que podés retirar en ${currency}`,
    withdrawable: "Retirable ahora",
    feesToWithdraw: "Honorarios por retirar",
    ownFunds: "Fondos propios en cajas de terceros",
    deficitTitle: "Hay un déficit de fondos de terceros: no se puede retirar nada",
    deficitText: (amount: string) =>
      `Faltan ${amount} para cubrir lo que le debés a terceros. Hasta cubrirlo no se retira nada, tampoco honorarios.`,
    exceeds: (max: string) =>
      `El retiro supera lo retirable (${max}). Si lo enviás, la API lo va a rechazar para no dejar sin cobertura a los terceros.`,
    feesExceed: (max: string) =>
      `Los honorarios superan lo que tenés por retirar (${max}). Si lo enviás, la API lo va a rechazar.`,
  },
  failure: {
    coverageDeficit: (amount: string) =>
      `No se registró el retiro: hoy faltan ${amount} para cubrir los fondos de terceros, y con un déficit no se retira nada, tampoco honorarios. Primero cubrí el déficit.`,
    coverageExceeds: (max: string) =>
      `No se registró el retiro: dejaría sin cobertura a los terceros. Hoy podés retirar hasta ${max}.`,
    coverageGeneric:
      "La caja no tiene saldo suficiente o el retiro dejaría sin cobertura los fondos de terceros. Revisá la cobertura y reintentá.",
    sourceBalance:
      "La caja de origen no tiene saldo suficiente para este traspaso. Elegí otra caja o bajá el monto.",
    reverseNoFunds:
      "No se pudo revertir: la caja de destino ya no tiene ese dinero o la reversa dejaría sin cobertura a los terceros. Solo el dueño puede revertir con déficit.",
    alreadyReversed: "Este traspaso ya estaba revertido. Actualizá la pantalla.",
    idempotency:
      "Ya enviamos otro traspaso distinto con esta misma clave. Cerrá la ventana, abrila de nuevo y reintentá.",
    custody:
      "Las cajas elegidas no sirven para este tipo de traspaso: revisá el tipo de fondos de cada una.",
    currency: "Las cajas elegidas son de monedas distintas.",
    accountKind: "Un depósito va de una caja de efectivo a una cuenta bancaria.",
    accountInactive: "Alguna de las cajas está inactiva. Elegí otra.",
    forbiddenOwner:
      "Esta operación es solo del dueño de la inmobiliaria. Pedile que la haga o que te cambie el rol.",
  },
  reverse: {
    title: "Revertir el traspaso",
    warning:
      "La reversa devuelve la plata a la caja de origen y no se puede deshacer. Si fue un retiro con honorarios, los honorarios vuelven a quedar por retirar.",
    submit: "Revertir traspaso",
  },
} as const;

export const COVERAGE_MESSAGES = {
  title: "Cobertura de fondos de terceros",
  intro:
    "Lo que tenés en cajas de terceros tiene que alcanzar para pagar lo que le debés a propietarios, inquilinos (depósitos) y proveedores. El excedente y los honorarios son lo único que podés retirar.",
  loading: "Cargando cobertura",
  back: "Volver a Caja y bancos",
  errorTitle: "No pudimos cargar la cobertura",
  emptyTitle: "No hay fondos de terceros para cubrir",
  emptyText: "Cuando tengas cajas de terceros o saldos a pagar, vas a ver acá si están cubiertos.",
  covered: "Cubierto",
  deficit: "Con déficit",
  currencyTitle: (currency: string) => `Cobertura en ${currency}`,
  deficitTitle: "Faltan fondos de terceros",
  deficitText: (amount: string) =>
    `Faltan ${amount} para cubrir lo que le debés a terceros. Mientras haya déficit no se puede retirar nada, tampoco honorarios. Cargá o traspasá fondos a una caja de terceros.`,
  coveredText: "Los fondos de terceros alcanzan para cubrir todo lo que debés.",
  summary: {
    thirdPartyCash: "En cajas de terceros",
    liabilities: "Lo que debés a terceros",
    surplus: "Excedente",
    feesToWithdraw: "Honorarios por retirar",
    ownFunds: "Fondos propios en cajas de terceros",
    withdrawable: "Podés retirar",
  },
  cashTitle: "Cajas de terceros",
  cashColumns: { name: "Caja", balance: "Saldo" },
  noCashAccounts: "No hay cajas de terceros en esta moneda.",
  liabilitiesTitle: "Lo que debés a terceros",
  liabilityColumns: { account: "Concepto", amount: "Monto" },
  liabilitiesTotal: "Total",
  withdrawCta: "Retirar fondos propios",
  withdrawNote: "El retiro lo hace solo el dueño.",
} as const;

/** Textos de los codigos de dominio de los traspasos. Se decide por el codigo, nunca por el texto de la API. */
const CODE_TEXTS: Record<string, string> = {
  ALREADY_REVERSED: TRANSFER_MESSAGES.failure.alreadyReversed,
  IDEMPOTENCY_CONFLICT: TRANSFER_MESSAGES.failure.idempotency,
  CASH_ACCOUNT_CUSTODY_INVALID: TRANSFER_MESSAGES.failure.custody,
  CURRENCY_MISMATCH: TRANSFER_MESSAGES.failure.currency,
  ACCOUNT_KIND_INVALID: TRANSFER_MESSAGES.failure.accountKind,
  ACCOUNT_INACTIVE: TRANSFER_MESSAGES.failure.accountInactive,
  BACKDATE_NOT_ALLOWED: "La fecha no es válida: no puede ser futura ni demasiado antigua.",
};

/** Texto de un fallo que no es el rechazo por cobertura (ese lo arma el dialogo con la cobertura a la vista). */
export function transferFailureText(
  kind: CallFailureKind,
  code: string | undefined,
  apiMessage: string,
): string {
  if (code !== undefined && CODE_TEXTS[code]) return CODE_TEXTS[code];
  return sharedFailureText(kind, code, apiMessage);
}

/** `true` si repetir el mismo envio tiene sentido (la operacion pudo no llegar a la API). */
export function isRetryableFailure(kind: CallFailureKind): boolean {
  return kind === "unavailable" || kind === "unknown" || kind === "rate_limited";
}
