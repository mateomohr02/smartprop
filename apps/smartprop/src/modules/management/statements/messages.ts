/** Textos de G11 · Cuenta corriente. */
export const STATEMENT_MESSAGES = {
  loading: "Cargando la cuenta corriente",
  rangeInvalid: "La fecha «desde» no puede ser posterior a «hasta».",
  filterLabel: "Filtrar por fecha",
  filterFrom: "Desde",
  filterTo: "Hasta",
  filterApply: "Filtrar",
  filterClear: "Quitar filtro",
  currencyLabel: "Moneda de la cuenta corriente",
  currencyChip: { ARS: "Pesos (ARS)", USD: "Dólares (USD)" },
  lessee: {
    title: "Cuenta corriente del inquilino",
    intro:
      "Lo que se emitió y lo que se cobró de este contrato, con el saldo después de cada movimiento.",
    backToLease: "Volver al contrato",
    contract: (number: number) => `Contrato N.º ${number}`,
    balanceDue: "Saldo que debe",
    balanceDueHint: "Negativo: el inquilino pagó de más.",
  },
  owner: {
    title: "Cuenta corriente del propietario",
    intro:
      "Lo que se le debe al propietario y las rentas devengadas, con el saldo después de cada movimiento.",
    backToPerson: "Volver a la persona",
    payable: "Saldo a favor del propietario",
    payableHint: "Es lo que se le debe pagar en esta moneda.",
  },
  table: {
    date: "Fecha",
    concept: "Concepto",
    debit: "Debe",
    credit: "Haber",
    balance: "Saldo",
    opening: "Saldo anterior",
    totals: "Totales del período",
    closing: "Saldo al cierre",
    noLines: "Sin movimientos en este período.",
  },
  empty: {
    title: "Todavía no hay movimientos",
    text: "Cuando se emitan cuotas y se registren cobros, vas a verlos acá.",
    noResultsTitle: "No hay movimientos en esas fechas",
    noResultsText: "Probá con otro rango o quitá el filtro.",
  },
  errorTitle: "No pudimos cargar la cuenta corriente",
} as const;
