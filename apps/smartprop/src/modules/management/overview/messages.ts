/** Textos de interfaz del resumen de la gestion (G1). Los importes y fechas se formatean en el componente. */
export const MESSAGES = {
  title: "Resumen de gestión",
  loading: "Cargando el resumen de la gestión",
  asOf: (day: string, period: string) => `Al ${day} · cuotas de ${period}`,
  settingsLink: "Configuración",
  kpi: {
    contracts: "Contratos activos",
    contractsLink: "Ver los contratos",
    installments: "Cuotas del mes",
    installmentsHint: (voided: number) =>
      voided === 0
        ? "Todas vigentes"
        : `Sin contar ${voided === 1 ? "1 anulada" : `${voided} anuladas`}`,
    critical: "Alertas críticas",
    criticalNone: "Ninguna abierta",
    criticalLink: "Ver las críticas",
    allAlertsLink: "Ver todas las alertas",
  },
  installments: {
    title: "Facturado y cobrado",
    byStatus: "Por estado",
    billed: "Facturado",
    collected: "Cobrado",
    collectedShare: (pct: number) => `${pct} % cobrado`,
    none: "Todavía no hay cuotas este mes.",
    link: "Ver las cobranzas",
  },
  overdue: {
    title: "Deuda vencida",
    capital: "Capital vencido",
    lateFee: "Punitorios devengados",
    scope: (installments: number, contracts: number) =>
      `${installments === 1 ? "1 cuota" : `${installments} cuotas`} en ${
        contracts === 1 ? "1 contrato" : `${contracts} contratos`
      }`,
    none: "No hay deuda vencida.",
    link: "Ver el informe de morosidad",
  },
  toSettle: {
    title: "A liquidar a propietarios",
    amount: "Saldo a favor",
    owners: (n: number) => (n === 1 ? "1 propietario" : `${n} propietarios`),
    none: "No hay saldos para liquidar.",
    link: "Ver las liquidaciones",
  },
  coverage: {
    title: "Fondos de terceros",
    covered: "Cubiertos",
    deficit: "Con déficit",
    deficitText: (amount: string) => `Faltan ${amount} para cubrir lo que se debe a terceros.`,
    coveredText: "Lo que hay en cajas de terceros alcanza para lo que se debe.",
    none: "Todavía no hay cajas de terceros.",
    unavailable: "No pudimos leer la cobertura. Probá de nuevo en unos segundos.",
    link: "Ver la cobertura",
  },
  empty: {
    title: "Todavía no hay nada para resumir",
    text: "Cuando cargues tu primer contrato activo, acá vas a ver las cuotas del mes, la deuda vencida y lo que hay que liquidar.",
    primary: "Cargar un contrato",
    secondary: "Cargar una persona",
  },
  error: {
    title: "No pudimos cargar el resumen",
    text: "Tuvimos un problema al conectarnos. Probá de nuevo en unos segundos.",
    retry: "Reintentar",
  },
} as const;
