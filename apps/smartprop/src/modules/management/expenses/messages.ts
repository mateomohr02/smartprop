import type { ExpenseCategory, ExpenseChargedTo, ExpenseStatus } from "@smartprop/shared";
import type { CallFailureKind } from "@/lib/api/server/action-call";
import { failureText as sharedFailureText } from "@/modules/management/shared/messages";

/** Textos de G9 · Gastos. */

export const CHARGED_TO_LABELS: Record<ExpenseChargedTo, string> = {
  owner: "Del propietario",
  lessee: "Del inquilino (con reintegro)",
  agency: "De la inmobiliaria",
};

export const CHARGED_TO_HELP: Record<ExpenseChargedTo, string> = {
  owner:
    "Se descuenta de lo que le corresponde a cada propietario, según su porcentaje, en la próxima liquidación.",
  lessee:
    "Se descuenta de los propietarios y se le cobra al inquilino en su próxima cuota, como reintegro.",
  agency: "Es un gasto propio de la inmobiliaria: sale de una caja propia y no toca a terceros.",
};

export const CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  maintenance: "Mantenimiento",
  repair: "Reparación",
  taxes: "Impuestos y tasas",
  utilities: "Servicios",
  insurance: "Seguro",
  other: "Otro",
};

export const STATUS_LABELS: Record<ExpenseStatus, string> = {
  registered: "Por pagar",
  paid: "Pagado",
  void: "Anulado",
};

export const STATUS_TONES = {
  registered: "warn",
  paid: "ok",
  void: "muted",
} as const satisfies Record<ExpenseStatus, string>;

export const EXPENSE_MESSAGES = {
  list: {
    title: "Gastos",
    subtitle:
      "Gastos de los inmuebles y de la inmobiliaria: registralos, pagalos y, si hace falta, anulalos.",
    loading: "Cargando gastos",
    newButton: "Registrar gasto",
    filterLabel: "Estado del gasto",
    allStatuses: "Todos",
    emptyTitle: "Todavía no registraste gastos",
    emptyText: "Cuando cargues un arreglo, un impuesto o un servicio, aparece acá.",
    noResultsTitle: "No hay gastos con ese filtro",
    noResultsText: "Probá con otro estado o quitá el filtro.",
    errorTitle: "No pudimos cargar los gastos",
    scopedNote: "Estás viendo los gastos de un inmueble, proveedor o contrato.",
    clearScope: "Ver todos los gastos",
    columns: {
      date: "Fecha",
      concept: "Concepto",
      chargedTo: "A cargo de",
      detail: "Inmueble y proveedor",
      amount: "Monto",
      status: "Estado",
    },
    openDetail: (date: string, description: string) => `Abrir el gasto del ${date}: ${description}`,
    noProperty: "Sin inmueble",
  },
  form: {
    title: "Registrar gasto",
    back: "Volver a gastos",
    chargedTo: "¿A cargo de quién es?",
    property: "Inmueble",
    propertyHint: "Escribí la dirección para buscarlo.",
    propertyPlaceholder: "Dirección del inmueble",
    propertyNoResults: "No encontramos inmuebles administrados con esa búsqueda.",
    supplier: "Proveedor",
    supplierHintRequired:
      "Escribí el nombre para buscarlo. Tiene que estar cargado como proveedor.",
    supplierHintOptional: "Opcional. Escribí el nombre para buscarlo.",
    supplierPlaceholder: "Nombre del proveedor",
    supplierNoResults:
      "No encontramos proveedores con ese nombre. Cargalo en Personas con el rol proveedor.",
    searchFailed: "No pudimos buscar. Probá de nuevo.",
    contract: "Contrato",
    contractHintLessee: "Del contrato salen los titulares y el reintegro al inquilino.",
    contractHintOwner: "Opcional. Si lo elegís, el gasto usa los titulares de ese contrato.",
    contractNone: "Sin contrato",
    chooseContract: "Elegí el contrato",
    contractLoading: "Buscando contratos...",
    contractsUnavailable: "No pudimos leer los contratos del inmueble. Probá de nuevo.",
    noContracts: "Este inmueble no tiene contratos activos ni finalizados.",
    contractOption: (number: number, lessee: string, currency: string) =>
      `N.º ${number} · ${lessee} · ${currency}`,
    category: "Categoría",
    description: "Descripción",
    descriptionHint: "Se imprime en la liquidación: no pongas datos personales.",
    amount: "Monto",
    amountHint: "Por ejemplo, 85.000,50.",
    currency: "Moneda",
    currencyFromContract: "La moneda es la del contrato.",
    incurredOn: "Fecha del gasto",
    paymentTitle: "Pago",
    payNow: "Pagarlo ahora",
    payNowHint: "Registra también el pago desde una caja.",
    cashAccount: "Caja de la que sale",
    cashAccountHintThird:
      "El gasto es de propietarios o del inquilino: sale de una caja de fondos de terceros.",
    cashAccountHintOwn: "El gasto es de la inmobiliaria: sale de una caja propia.",
    chooseAccount: "Elegí una caja",
    noAccounts: "No hay una caja activa de esta moneda y de los fondos que exige este gasto.",
    accountsUnavailable:
      "No pudimos leer las cajas. No se puede pagar ahora: registrá el gasto y pagalo después.",
    paidOn: "Fecha del pago",
    review: "Revisar y registrar",
    working: "Registrando...",
    retryNote: "Podés reintentar: si el gasto ya se había registrado, no se duplica.",
    unconfirmed: "No recibimos la respuesta. Reintentá: si el gasto ya se registró, no se duplica.",
    propertyRequired: "Elegí el inmueble.",
    supplierRequired: "Elegí el proveedor.",
    contractRequired: "Elegí el contrato del inquilino.",
    descriptionRequired: "Escribí una descripción.",
    descriptionTooLong: (max: number) => `La descripción no puede superar los ${max} caracteres.`,
    amountInvalid: "Escribí un monto válido, por ejemplo 85.000,50.",
    amountPositive: "El monto tiene que ser mayor a cero.",
    dateInvalid: "Elegí una fecha válida.",
    dateFuture: "La fecha no puede ser futura.",
    accountRequired: "Elegí la caja de pago.",
    accountMissing: "La caja elegida ya no está disponible.",
    currencyMismatch: "La caja es de otra moneda que el gasto.",
    custodyMismatch: "Esta caja no es de los fondos que exige el gasto.",
    confirmTitle: "¿Registrar este gasto?",
    confirmSubmit: "Registrar gasto",
    confirmText: (amount: string, who: string) => `Vas a registrar un gasto de ${amount} ${who}.`,
    confirmPaid: (account: string) => `Además se paga ahora desde «${account}».`,
    cancel: "Cancelar",
  },
  done: {
    title: "Gasto registrado",
    paidTitle: "Gasto registrado y pagado",
    text: "Quedó cargado. Lo ves en la lista y, cuando corresponda, entra en la próxima liquidación.",
    open: "Ver el gasto",
    another: "Registrar otro gasto",
    list: "Volver a gastos",
    deficitTitle: "Este gasto deja los fondos de terceros sin cobertura",
    deficitText: (amount: string) =>
      `Hoy faltan ${amount} para cubrir lo que le debés a terceros. Abrimos una alerta y, hasta cubrirlo, no se puede retirar nada, tampoco honorarios.`,
    deficitLink: "Ver la cobertura",
  },
  detail: {
    back: "Volver a gastos",
    heading: (description: string) => `Gasto: ${description}`,
    dataTitle: "Datos del gasto",
    notFoundCta: "Volver a gastos",
    loading: "Cargando gasto",
    errorTitle: "No pudimos cargar el gasto",
    labels: {
      chargedTo: "A cargo de",
      category: "Categoría",
      amount: "Monto",
      incurredOn: "Fecha del gasto",
      property: "Inmueble",
      supplier: "Proveedor",
      contract: "Contrato",
      paid: "Pagado",
      voidedAt: "Anulado",
    },
    paidWith: (date: string, account: string) => `${date}, desde «${account}»`,
    contractLabel: (number: number) => `N.º ${number}`,
    sharesTitle: "Partes por propietario",
    sharesIntro:
      "Cada titular paga la parte que le corresponde según su porcentaje; suman el monto del gasto.",
    sharesColumns: { owner: "Propietario", amount: "Parte", settlement: "Liquidación" },
    inSettlement: "Incluida",
    notInSettlement: "Todavía no",
    shareVoided: "Anulada",
    reimbursementTitle: "Reintegro al inquilino",
    reimbursementText: (amount: string, period: string) =>
      `Se le cobra ${amount} al inquilino en la cuota de ${period}.`,
    voidedNote: "Este gasto está anulado: no se descuenta a nadie ni se cobra reintegro.",
    pay: "Pagar",
    void: "Anular",
    paidNote: "Ya está pagado.",
  },
  pay: {
    title: "Pagar el gasto",
    intro: (amount: string) => `Elegí la caja de la que sale el pago de ${amount}.`,
    account: "Caja",
    chooseAccount: "Elegí una caja",
    paidOn: "Fecha del pago",
    submit: "Registrar pago",
    working: "Pagando...",
    cancel: "Cancelar",
    done: "Pago registrado.",
    unconfirmed: "No recibimos la respuesta. Reintentá: si el pago ya se registró, no se duplica.",
    retryNote: "Podés reintentar: si el pago ya se había registrado, no se duplica.",
    accountRequired: "Elegí la caja de pago.",
    dateInvalid: "Elegí una fecha válida.",
    dateFuture: "La fecha no puede ser futura.",
    noAccounts: "No hay una caja activa de esta moneda y de los fondos que exige este gasto.",
    accountsUnavailable: "No pudimos leer las cajas. Probá de nuevo más tarde.",
    hintThird:
      "El gasto es de propietarios o del inquilino: sale de una caja de fondos de terceros.",
    hintOwn: "El gasto es de la inmobiliaria: sale de una caja propia.",
  },
  void: {
    title: "Anular el gasto",
    warning:
      "Al anular, el gasto deja de descontarse a los propietarios y se revierte el reintegro al inquilino. Si estaba pagado, también vuelve la plata a la caja. No se puede deshacer.",
    submit: "Anular gasto",
    done: "Gasto anulado.",
  },
} as const;

/** Textos de los codigos de dominio de los gastos. Se decide por el codigo, nunca por el texto de la API. */
const CODE_TEXTS: Record<string, string> = {
  EXPENSE_CUSTODY_MISMATCH:
    "La caja no corresponde a este gasto: los gastos de propietarios o del inquilino salen de una caja de fondos de terceros, y los de la inmobiliaria, de una caja propia. Elegí otra caja.",
  CURRENCY_MISMATCH:
    "La moneda del gasto no coincide con la de la caja, del contrato o del inmueble.",
  INSUFFICIENT_THIRD_PARTY_FUNDS:
    "La caja no tiene saldo suficiente para pagar este gasto. Cargá o traspasá fondos, o elegí otra caja.",
  IN_ISSUED_SETTLEMENT:
    "Este gasto ya está incluido en una liquidación emitida. Anulá la liquidación antes de anular el gasto.",
  ALREADY_REVERSED: "Este gasto ya estaba anulado. Actualizá la pantalla.",
  INVALID_TRANSITION:
    "El gasto cambió de estado y esta acción ya no corresponde. Actualizá la pantalla.",
  IDEMPOTENCY_CONFLICT:
    "Ya enviamos otro gasto distinto con esta misma clave. Cerrá la ventana, abrila de nuevo y reintentá.",
  OWNERS_REQUIRED:
    "El inmueble no tiene propietarios cargados. Cargalos desde Inmuebles y volvé a intentar.",
  OWNER_SHARES_INVALID: "Los porcentajes de los propietarios tienen que sumar exactamente 100 %.",
  ACCOUNT_INACTIVE: "La caja elegida está inactiva. Elegí otra.",
  AMOUNT_LIMIT_EXCEEDED: "El importe supera el tope permitido para esta moneda.",
  BACKDATE_NOT_ALLOWED: "La fecha no es válida: no puede ser futura ni demasiado antigua.",
};

/** Texto para el usuario de un fallo de la API. */
export function failureText(
  kind: CallFailureKind,
  code: string | undefined,
  apiMessage: string,
): string {
  if (code !== undefined && CODE_TEXTS[code]) return CODE_TEXTS[code];
  return sharedFailureText(kind, code, apiMessage);
}

/** `true` si repetir el mismo envio tiene sentido (la operacion pudo no llegar a la API). */
export function isRetryable(kind: CallFailureKind): boolean {
  return kind === "unavailable" || kind === "unknown" || kind === "rate_limited";
}
