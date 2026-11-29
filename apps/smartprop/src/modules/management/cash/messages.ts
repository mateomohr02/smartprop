import type {
  CashAccountKind,
  CashCustody,
  LedgerDirection,
  LedgerTransactionKind,
  ManagementCurrency,
} from "@smartprop/shared";

/** Textos de G10 · Caja y bancos (parte 1: cajas y movimientos). */
export const CASH_MESSAGES = {
  list: {
    title: "Caja y bancos",
    intro:
      "Las cajas y cuentas bancarias donde entra y sale la plata de la inmobiliaria, con su saldo al día de hoy.",
    loading: "Cargando cajas y bancos",
    errorTitle: "No pudimos cargar las cajas",
    errorText: "Tuvimos un problema al conectarnos. Probá de nuevo en unos segundos.",
    retry: "Reintentar",
    emptyTitle: "Todavía no cargaste cajas",
    emptyText:
      "Creá una caja de efectivo o una cuenta bancaria para registrar cobros, depósitos y pagos.",
    create: "Nueva caja",
    totalsTitle: "Saldo total por moneda",
    totalsHint: "Suma de las cajas activas. Cada moneda va por separado.",
    inactiveNote: "Las cajas inactivas no se pueden elegir en cobros ni depósitos.",
    columns: {
      name: "Caja",
      kind: "Clase",
      custody: "Fondos",
      currency: "Moneda",
      balance: "Saldo",
      status: "Estado",
      actions: "Acciones",
    },
    active: "Activa",
    inactive: "Inactiva",
    movements: "Movimientos",
    movementsOf: (name: string) => `Ver movimientos de ${name}`,
    edit: "Editar",
    editOf: (name: string) => `Editar ${name}`,
    deactivate: "Desactivar",
    deactivateOf: (name: string) => `Desactivar ${name}`,
    activate: "Activar",
    activateOf: (name: string) => `Activar ${name}`,
    bankLine: (bank: string | null, last4: string | null) =>
      [bank, last4 ? `cuenta terminada en ${last4}` : null].filter(Boolean).join(" · "),
  },
  form: {
    createTitle: "Nueva caja",
    editTitle: "Editar caja",
    name: "Nombre",
    nameHint: "Tiene que ser único entre tus cajas activas. Por ejemplo, «Caja de oficina».",
    kind: "Clase",
    custody: "De quién es la plata",
    custodyHint:
      "Fondos de terceros: plata de propietarios o inquilinos que administrás. Propios: plata de la inmobiliaria.",
    currency: "Moneda",
    bankName: "Banco",
    bankNameHint: "Opcional.",
    last4: "Últimos 4 dígitos de la cuenta",
    last4Hint: "Opcional. Nunca guardamos el CBU completo.",
    immutableHint:
      "La clase, los fondos y la moneda no se pueden cambiar después de crear la caja.",
    save: "Guardar",
    saving: "Guardando...",
    cancel: "Cancelar",
    nameTaken: "Ya hay una caja activa con ese nombre. Elegí otro.",
  },
  deactivate: {
    title: (name: string) => `¿Desactivar «${name}»?`,
    text: "Dejará de ofrecerse en cobros y depósitos. Sus movimientos se conservan y la podés volver a activar.",
    confirm: "Desactivar caja",
    hasBalance: "No podés desactivar una caja que tiene saldo. Dejala en cero y probá de nuevo.",
  },
  movements: {
    title: (name: string) => `Movimientos de ${name}`,
    intro: "Todo lo que entró y salió de esta caja, del más reciente al más antiguo.",
    back: "Volver a Caja y bancos",
    loading: "Cargando movimientos",
    balance: "Saldo actual",
    errorTitle: "No pudimos cargar los movimientos",
    emptyTitle: "Esta caja todavía no tiene movimientos",
    emptyText: "Los cobros, pagos y depósitos que registres van a aparecer acá.",
    noResultsTitle: "No hay movimientos en esas fechas",
    noResultsText: "Probá con otro rango o quitá el filtro.",
    filterFrom: "Desde",
    filterTo: "Hasta",
    filterApply: "Filtrar",
    filterClear: "Quitar filtro",
    filterLabel: "Filtrar por fecha",
    rangeInvalid: "La fecha «desde» no puede ser posterior a «hasta».",
    columns: {
      date: "Fecha",
      concept: "Concepto",
      in: "Entra",
      out: "Sale",
    },
  },
} as const;

export const KIND_LABELS: Record<CashAccountKind, string> = {
  cash: "Efectivo",
  bank: "Banco",
};

export const CUSTODY_LABELS: Record<CashCustody, string> = {
  third_party: "De terceros",
  own: "Propios",
};

export const CURRENCY_LABELS: Record<ManagementCurrency, string> = {
  ARS: "Pesos (ARS)",
  USD: "Dólares (USD)",
};

/** Concepto de un movimiento de caja, por la clase de operación que lo originó. */
export const TRANSACTION_KIND_LABELS: Record<LedgerTransactionKind, string> = {
  installment_issue: "Emisión de cuota",
  lease_payment: "Cobro de alquiler",
  expense_register: "Gasto registrado",
  expense_payment: "Pago de gasto",
  settlement_payment: "Pago de liquidación",
  cash_transfer: "Traspaso entre cajas",
  deposit_received: "Depósito en garantía recibido",
  deposit_returned: "Depósito en garantía devuelto",
  opening_balance: "Saldo inicial",
  reversal: "Reversa",
};

export const DIRECTION_LABELS: Record<LedgerDirection, string> = {
  debit: "Entrada",
  credit: "Salida",
};
