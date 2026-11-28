import type { IndexSeries } from "@smartprop/shared";
import type { IndexDecimalFailure } from "./lib/decimal";

/** Textos de interfaz de B5 · Indices (backoffice del superadmin). */

export const SERIES_LABELS: Record<IndexSeries, string> = { icl: "ICL", ipc: "IPC" };

export const SERIES_DESCRIPTIONS: Record<IndexSeries, string> = {
  icl: "Índice para Contratos de Locación (BCRA), un valor por día.",
  ipc: "Índice de precios al consumidor (INDEC), un valor por mes (día 1).",
};

export const DECIMAL_ERRORS: Record<IndexDecimalFailure, string> = {
  empty: "Ingresá el valor del índice.",
  not_a_number:
    "El valor no es un número. Usá solo dígitos y una coma o un punto para los decimales.",
  negative: "El valor no puede ser negativo.",
  zero: "El valor tiene que ser mayor a cero.",
  too_many_decimals: "El valor admite hasta 6 decimales.",
  too_high: "El valor es demasiado alto.",
};

export const INDEXES_MESSAGES = {
  title: "Índices",
  intro:
    "Valores de ICL e IPC que usan los ajustes de alquiler de todas las inmobiliarias. Los trae el proveedor; si falta alguno, cargalo a mano.",
  seriesNav: "Serie del índice",
  lastProvider: (date: string) => `Último valor del proveedor: ${date}`,
  noProviderYet: "El proveedor todavía no trajo ningún valor de esta serie.",
  status: {
    upToDate: "Sin faltantes",
    overdue: (n: number) =>
      n === 1 ? "1 valor faltante vencido" : `${n} valores faltantes vencidos`,
    awaiting: (n: number) =>
      n === 1 ? "1 valor esperado en plazo" : `${n} valores esperados en plazo`,
  },
  rangeTitle: "Rango",
  from: "Desde",
  to: "Hasta",
  applyRange: "Ver rango",
  clearRange: "Quitar rango",
  truncated: (n: number) =>
    `Se muestran los ${n} valores más recientes. Acotá el rango para ver los anteriores.`,
  load: "Cargar valor",
  correct: "Corregir",
  fill: "Cargar",
  columns: {
    date: "Fecha",
    value: "Valor",
    source: "Origen",
    by: "Cargado por",
    updated: "Actualizado",
    actions: "Acciones",
  },
  tableCaption: (series: string) => `Valores del índice ${series}`,
  source: { provider: "Proveedor", manual: "Manual" },
  providerAuto: "Automático",
  manualBy: (shortId: string) => `Superadmin ${shortId}`,
  manualUnknown: "Superadmin",
  missing: {
    overdue: "Falta",
    awaiting: "Esperado",
    single: "No hay valor para esta fecha.",
    range: (count: number, from: string, to: string) =>
      `Faltan ${count} valores, del ${from} al ${to}.`,
    deadline: (date: string) => `Se espera hasta el ${date}.`,
    overdueNote: (date: string) => `Venció el ${date}.`,
  },
  empty: {
    title: "Todavía no hay valores en este rango",
    text: "Probá con otro rango o cargá un valor a mano.",
  },
  loadError: {
    title: "No pudimos cargar los índices",
    text: "Hubo un problema al consultar los valores. Probá de nuevo en un momento.",
  },
  form: {
    titleNew: (series: string) => `Cargar un valor de ${series}`,
    titleCorrect: (series: string) => `Corregir un valor de ${series}`,
    date: "Fecha",
    month: "Mes (AAAA-MM)",
    dateIcl: "Día al que corresponde el valor. No puede ser futuro.",
    dateIpc: "El IPC se carga por mes: queda el día 1. No puede ser futuro.",
    value: "Valor (nivel del índice)",
    valueHint: "Usá coma o punto para los decimales, hasta 6. Ejemplo: 8,123456.",
    review: "Revisar",
    cancel: "Cancelar",
    back: "Volver",
    confirm: "Confirmar y guardar",
    saving: "Guardando…",
    dateRequired: "Elegí la fecha del valor.",
    dateInvalid: "La fecha no es válida.",
    confirmTitle: "Confirmá la carga manual",
    summarySeries: "Serie",
    summaryDate: "Fecha",
    summaryValue: "Valor",
    isNew: "Todavía no hay un valor para esta fecha: se va a crear como manual.",
    replacesProvider: (current: string) =>
      `Hoy este valor es del proveedor (${current}). Al guardarlo pasa a ser manual: el proveedor ya no lo va a pisar y queda a tu nombre en la auditoría.`,
    replacesManual: (current: string) =>
      `Reemplaza el valor manual actual (${current}). Queda registrado en la auditoría.`,
    sameValue: "Es el mismo valor que ya está guardado.",
    effect:
      "Los ajustes que esperaban este valor pasan a «propuestos» en la próxima corrida de preparación de ajustes.",
  },
  saved: (series: string, date: string, value: string) =>
    `Guardamos ${series} del ${date}: ${value} (manual).`,
  indexValueInvalid: "El valor o la fecha no son válidos para este índice.",
} as const;
