/** Textos de G13 · Reportes: morosidad, contratos vigentes y libro diario en CSV. */

export type ReportKey = "morosidad" | "contratos" | "libro";

/** Avisos que deja la ruta de descarga al volver a la pantalla (`?aviso=`). Vocabulario cerrado. */
export const DOWNLOAD_NOTICES = ["rango", "limite", "permiso", "plan", "falla", "red"] as const;
export type DownloadNotice = (typeof DOWNLOAD_NOTICES)[number];

export const REPORT_MESSAGES = {
  title: "Reportes",
  intro:
    "Morosidad, contratos vigentes y el libro diario para tu contador. Los importes van siempre por moneda: no se suman pesos con dólares.",
  loading: "Cargando reportes",
  tabsLabel: "Reportes",
  tabs: {
    morosidad: "Morosidad",
    contratos: "Contratos vigentes",
    libro: "Libro diario",
  } satisfies Record<ReportKey, string>,
  notices: {
    rango: "El rango elegido no es válido. Revisá las fechas e intentá de nuevo.",
    limite:
      "Ya hiciste el máximo de descargas del libro diario por hora. Esperá un rato y probá de nuevo.",
    permiso:
      "No tenés permiso para descargar este reporte. Consultá con el dueño de tu inmobiliaria.",
    plan: "La gestión inmobiliaria no está habilitada para tu inmobiliaria.",
    falla: "No pudimos preparar el archivo. Probá de nuevo en unos segundos.",
    red: "No pudimos conectarnos con el servidor. Probá de nuevo en unos segundos.",
  } satisfies Record<DownloadNotice, string>,
  currency: {
    label: "Moneda",
    all: "Todas",
    ARS: "Pesos (ARS)",
    USD: "Dólares (USD)",
  },
  csv: {
    download: "Descargar CSV",
    downloadFor: (report: string) => `Descargar ${report} en CSV`,
    hint: "El archivo incluye todo el reporte, no solo esta página, y se abre en cualquier planilla.",
  },
  money: {
    totalsTitle: "Totales por moneda",
  },
  delinquency: {
    title: "Morosidad",
    intro: "Contratos con cuotas vencidas e impagas, con sus punitorios a la fecha del reporte.",
    filterLabel: "Filtrar morosidad",
    asOf: "Al día",
    minDays: "Días de atraso desde",
    apply: "Filtrar",
    clear: "Quitar filtros",
    asOfLine: (day: string) => `Reporte al ${day}`,
    emptyTitle: "No hay contratos en mora",
    emptyText: "Ningún contrato tiene cuotas vencidas e impagas a esta fecha.",
    noResultsTitle: "No hay resultados con esos filtros",
    noResultsText: "Probá con menos días de atraso, otra fecha u otra moneda.",
    caption: "Contratos con deuda vencida",
    columns: {
      contract: "Contrato",
      property: "Inmueble",
      lessee: "Inquilino",
      oldest: "Vencimiento más antiguo",
      days: "Días de atraso",
      installments: "Cuotas vencidas",
      capital: "Capital",
      lateFee: "Punitorios",
      total: "Total adeudado",
      lastPayment: "Último cobro",
    },
    neverPaid: "Nunca cobró",
    contractLabel: (n: number) => `Contrato ${n}`,
    openContract: (n: number) => `Ver el contrato ${n}`,
    totals: {
      contracts: (n: number) => (n === 1 ? "1 contrato" : `${n} contratos`),
      capital: "Capital",
      lateFee: "Punitorios",
      total: "Total",
    },
    totalsNote: "Los totales son de todo el conjunto filtrado, no solo de esta página.",
  },
  contracts: {
    title: "Contratos vigentes",
    intro: "Contratos activos hoy, con su alquiler vigente y sus propietarios.",
    filterLabel: "Filtrar contratos vigentes",
    asOfLine: (day: string) => `Vigentes al ${day}`,
    emptyTitle: "No hay contratos vigentes",
    emptyText: "Cuando actives un contrato va a aparecer en este reporte.",
    noResultsTitle: "No hay contratos en esa moneda",
    noResultsText: "Probá con otra moneda o quitá el filtro.",
    caption: "Contratos vigentes",
    columns: {
      contract: "Contrato",
      property: "Inmueble",
      lessee: "Inquilino",
      owners: "Propietarios",
      term: "Vigencia",
      rent: "Alquiler vigente",
      index: "Índice",
      fee: "Honorarios",
    },
    termLine: (from: string, to: string) => `${from} al ${to}`,
    totals: {
      contracts: (n: number) => (n === 1 ? "1 contrato" : `${n} contratos`),
      rent: "Alquiler mensual vigente",
    },
  },
  ledger: {
    title: "Libro diario",
    intro:
      "Descargá el libro diario de un período para tu contador: una fila por movimiento, con debe y haber por moneda.",
    formLabel: "Descargar el libro diario",
    from: "Desde",
    to: "Hasta",
    maxRange: "El rango máximo es de 366 días.",
    download: "Descargar libro diario (CSV)",
    limitHint: "Podés hacer hasta 5 descargas por hora. Cada descarga queda registrada.",
    rangeMissing: "Elegí las dos fechas del período.",
  },
} as const;
