import type { AlertStatus } from "@smartprop/shared";

/** Textos de interfaz de las alertas de gestion (G12). Los rotulos de tipo y gravedad salen de `packages/shared`. */

export const STATUS_LABELS: Record<AlertStatus, string> = {
  open: "Abiertas",
  dismissed: "Descartadas",
  resolved: "Resueltas",
};

export const SEVERITY_TONES = {
  info: "neutral",
  warning: "warn",
  critical: "err",
} as const;

export const MESSAGES = {
  title: "Alertas",
  intro:
    "Lo que necesita tu atención en la gestión, de lo más grave a lo menos grave. Una alerta se cierra sola cuando se resuelve el problema.",
  loading: "Cargando las alertas",
  filtersLabel: "Filtros de alertas",
  filterButton: "Filtrar",
  clearFilters: "Limpiar filtros",
  statusFilter: "Estado",
  severityFilter: "Gravedad",
  typeFilter: "Tipo",
  allSeverities: "Todas las gravedades",
  allTypes: "Todos los tipos",
  summary: {
    title: "Resumen de alertas abiertas",
    total: (n: number) => (n === 1 ? "1 alerta abierta" : `${n} alertas abiertas`),
    none: "No hay alertas abiertas.",
    unavailable: "No pudimos leer el resumen.",
    bySeverityLabel: "Filtrar por gravedad",
    byTypeLabel: "Filtrar por tipo",
    filterHint: "Tocá un número para ver solo esas alertas; tocalo de nuevo para quitar el filtro.",
  },
  empty: {
    title: "No hay alertas abiertas",
    text: "Todo en orden: cuando algo necesite tu atención, aparece acá.",
  },
  emptyFiltered: {
    title: "No hay alertas con esos filtros",
    text: "Probá con otro estado, gravedad o tipo.",
    clear: "Quitar los filtros",
  },
  error: {
    title: "No pudimos cargar las alertas",
    text: "Tuvimos un problema al conectarnos. Probá de nuevo en unos segundos.",
    retry: "Reintentar",
  },
  dismiss: {
    button: "Descartar",
    label: (title: string) => `Descartar la alerta: ${title}`,
    hint: "Si el problema empeora, la alerta vuelve a aparecer.",
    done: "Descartamos la alerta. Si el problema empeora, vuelve a aparecer.",
    resolved: "Esa alerta ya se resolvió sola.",
    working: "Descartando…",
  },
  links: {
    contract: (number: number) => `Contrato N.º ${number}`,
    installment: "Ver la cuota",
    adjustments: "Ver los ajustes",
    person: "Ver la persona",
    settlements: "Ver las liquidaciones",
    coverage: "Ver la cobertura",
  },
  age: {
    created: "Desde",
  },
} as const;

export const FAILURES = {
  notFound: "Esa alerta ya no existe. Actualizamos la lista.",
} as const;
