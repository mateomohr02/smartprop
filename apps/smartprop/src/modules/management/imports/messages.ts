import { IMPORT_FAILURE_MESSAGES, type ImportFailureCode } from "@smartprop/shared";
import type { CallFailureKind } from "@/lib/api/server/action-call";
import { failureText as sharedFailureText } from "@/modules/management/shared/messages";
import type { FileProblem } from "./lib/file-check";
import type { TemplateNotice } from "./lib/paths";

/** Textos de interfaz de G14 · Importar desde planilla. */
export const IMPORT_MESSAGES = {
  title: "Importar desde una planilla",
  intro:
    "Pasá a SmartProp lo que hoy llevás en Excel: personas, inmuebles, contratos y saldos iniciales. Primero revisás todo; recién cuando confirmás se carga en el libro.",
  loading: "Cargando la importación",
  steps: {
    label: "Pasos de la importación",
    items: ["Plantilla", "Subir", "Revisar", "Resultado"],
    current: "paso actual",
    done: "listo",
  },

  template: {
    title: "1 · Descargá la plantilla",
    intro: "Tiene una hoja por tema. Completá las que necesites y dejá vacías las demás.",
    sheetsLabel: "Hojas de la plantilla",
    required: "Obligatorias",
    sampleWarning: {
      title: "La plantilla trae filas de ejemplo",
      text: "Borralas antes de subir el archivo: si quedan, se importan como si fueran datos tuyos.",
    },
    csv: "Descargar en CSV",
    xlsx: "Descargar en Excel",
    csvHint: "Un solo archivo; cada hoja empieza con una línea #hoja.",
    xlsxHint: "Un libro con una pestaña por hoja.",
    columns: (n: number) => (n === 1 ? "1 columna" : `${n} columnas`),
    notices: {
      permiso: "No tenés permiso para descargar la plantilla.",
      plan: "La gestión inmobiliaria no está habilitada para tu inmobiliaria.",
      red: "No pudimos conectarnos para bajar la plantilla. Probá de nuevo en unos segundos.",
      falla: "No pudimos bajar la plantilla. Probá de nuevo.",
    } satisfies Record<TemplateNotice, string>,
  },

  upload: {
    title: "2 · Subí tu planilla",
    intro: "Un archivo .xlsx o .csv de hasta 5 MB y 5.000 filas.",
    drop: "Arrastrá el archivo hasta acá",
    or: "o",
    choose: "Elegir archivo",
    change: "Elegir otro",
    selected: "Archivo elegido",
    submit: "Revisar planilla",
    working: "Revisando la planilla…",
    workingHint: "Estamos leyendo cada fila. Puede tardar unos segundos.",
    nothingLoaded: "Todavía no se carga nada: primero vas a ver una vista previa.",
    problems: {
      empty: "El archivo está vacío.",
      too_large: "El archivo pesa más de 5 MB. Dividilo o sacale lo que no haga falta.",
      format: "El archivo no es un .xlsx ni un .csv. Usá la plantilla de arriba.",
    } satisfies Record<FileProblem, string>,
    failures: {
      IMPORT_FILE_TOO_LARGE:
        "El archivo supera los 5 MB o las 5.000 filas. Dividilo en dos y subilos por separado.",
      IMPORT_FILE_INVALID:
        "El archivo no tiene el formato de la plantilla: revisá las hojas y los encabezados, y que no tenga fórmulas ni macros.",
      IMPORT_DUPLICATE_FILE:
        "Este mismo archivo ya se importó o se está importando. Si lo corregiste, guardalo de nuevo y subilo.",
      rate_limited:
        "Subiste muchas planillas en esta hora (el límite es de 10). Probá de nuevo más tarde.",
    } as Record<string, string>,
  },

  preview: {
    title: "3 · Revisá antes de confirmar",
    lead: (rows: number, valid: number, errors: number) =>
      errors === 0
        ? `Leímos ${rows} ${rows === 1 ? "fila" : "filas"} y todas están bien.`
        : `Leímos ${rows} ${rows === 1 ? "fila" : "filas"}: ${valid} ${valid === 1 ? "está bien" : "están bien"} y ${errors} ${errors === 1 ? "tiene error" : "tienen error"}.`,
    expires: (date: string) => `Podés confirmar hasta el ${date}; después se descarta.`,
    notLoadedYet: "Todavía no se cargó nada en el libro.",
    summary: {
      title: "Qué hay en cada hoja",
      sheet: "Hoja",
      total: "Filas",
      valid: "Válidas",
      error: "Con error",
      totalRow: "Total",
      empty: (names: string) => `Sin filas: ${names}.`,
    },
    errors: {
      title: "Filas con error",
      intro:
        "Corregilas en la planilla y volvé a subirla, o confirmá y las dejamos afuera. Los datos de cada celda no se muestran.",
      sheetsLabel: "Hoja con errores",
      table: "Errores de la hoja",
      row: "Fila",
      column: "Columna",
      problem: "Problema",
      rowHelp:
        "La fila 1 es la primera fila de datos de la hoja, la que está debajo del encabezado.",
      loading: "Cargando errores…",
      loadFailed: "No pudimos cargar los errores de esta hoja.",
      retry: "Reintentar",
      none: "Esta hoja no tiene filas con error.",
      count: (n: number) => (n === 1 ? "1 fila con error" : `${n} filas con error`),
    },
    opening: {
      title: "Saldos iniciales",
      intro:
        "Se asientan en una sola operación por moneda, contra el patrimonio de la inmobiliaria.",
      thirdPartyCash: "Cajas de terceros",
      ownCash: "Cajas propias",
      lesseeReceivable: "Cuotas adeudadas por inquilinos",
      ownerPayable: "A pagar a propietarios",
      deposits: "Depósitos en garantía",
      equity: "Diferencia con el patrimonio",
      coverage: "Cobertura de terceros",
      coverageSurplus: "Sobra",
      coverageDeficit: "Falta",
      noPreview:
        "Los saldos iniciales se muestran al subir la planilla. Si hace falta verlos de nuevo, cancelá y volvé a subirla.",
    },
    skipNote: (errors: number) =>
      errors === 1
        ? "La fila con error no se importa. Si querés incluirla, corregí la planilla y volvé a subirla."
        : `Las ${errors} filas con error no se importan. Si querés incluirlas, corregí la planilla y volvé a subirla.`,
    nothingValid: {
      title: "No hay ninguna fila para importar",
      text: "Todas las filas tienen error. Corregí la planilla y volvé a subirla.",
    },
    confirm: "Confirmar e importar",
    confirmSkipping: "Importar y omitir las filas con error",
    cancel: "Cancelar importación",
    cancelling: "Cancelando…",
    cancelFailed: "No pudimos cancelar la importación. Probá de nuevo.",
  },

  confirm: {
    title: "¿Cargar la importación en el libro?",
    textClean: (rows: number) =>
      `Se van a cargar ${rows} ${rows === 1 ? "fila" : "filas"} de una vez: o entra todo, o no entra nada.`,
    textSkipping: (valid: number, errors: number) =>
      `Se van a cargar ${valid} ${valid === 1 ? "fila" : "filas"} y se van a omitir ${errors} con error. Las omitidas no se cargan después: hay que volver a subirlas.`,
    permanent:
      "Esto escribe en el libro y no se deshace de una vez: lo que quede mal se corrige con reversas, una por una.",
    working: "Confirmando…",
    cancel: "Volver a la vista previa",
    confirm: "Sí, importar",
    failures: {
      IMPORT_HAS_ERRORS: "La importación tiene filas con error. Revisala de nuevo.",
      IMPORT_EXPIRED: "La importación venció. Subí la planilla de nuevo.",
      IMPORT_DUPLICATE_FILE: "Este mismo archivo ya se importó o se está importando.",
    } as Record<string, string>,
  },

  result: {
    title: "4 · Resultado",
    running: {
      title: "Estamos cargando tu planilla",
      text: "Puede tardar un minuto. Podés salir de esta pantalla: la importación sigue sola.",
      slow: "Está tardando más de lo normal. Sigue en curso; volvé a mirar en unos minutos.",
      refresh: "Actualizar estado",
      checkFailed: "No pudimos consultar el estado. Probá de nuevo.",
    },
    completed: {
      title: "Importación terminada",
      text: (applied: number) =>
        `Se cargaron ${applied} ${applied === 1 ? "fila" : "filas"} en el libro.`,
      skipped: (n: number) =>
        n === 1 ? "Se omitió 1 fila con error." : `Se omitieron ${n} filas con error.`,
      sheet: "Hoja",
      applied: "Cargadas",
      omitted: "Omitidas",
      next: "Seguí por acá",
    },
    failed: {
      title: "No se pudo completar la importación",
      generic: "No se cargó nada. Volvé a subir la planilla.",
      again: "Subir la planilla de nuevo",
    },
    expired: {
      title: "La importación venció",
      text: "Pasaron más de 7 días sin confirmarla y se descartó. No se cargó nada.",
      again: "Subir la planilla de nuevo",
    },
    cancelled: {
      title: "Cancelaste la importación",
      text: "No se cargó nada y descartamos los datos de la planilla.",
      again: "Subir otra planilla",
    },
    links: {
      people: "Personas",
      properties: "Inmuebles",
      contracts: "Contratos",
    },
  },

  notFound:
    "No encontramos esa importación. Puede que ya no exista o que sea de otra inmobiliaria.",
  retryLoad: "Reintentar",
} as const;

/** Texto de por que fallo una importacion al aplicarse (sin datos personales). */
export function failureMessage(code: ImportFailureCode | null): string {
  return code ? IMPORT_FAILURE_MESSAGES[code] : IMPORT_MESSAGES.result.failed.generic;
}

/** Texto de un fallo al subir: primero el codigo de dominio, despues el tipo de fallo. */
export function uploadFailureText(
  kind: CallFailureKind,
  code: string | undefined,
  apiMessage: string,
): string {
  const t = IMPORT_MESSAGES.upload.failures;
  if (code && t[code]) return t[code];
  if (kind === "rate_limited") return t.rate_limited ?? "";
  return sharedFailureText(kind, code, apiMessage);
}

/** Texto de un fallo al confirmar. */
export function confirmFailureText(
  kind: CallFailureKind,
  code: string | undefined,
  apiMessage: string,
): string {
  const known = code ? IMPORT_MESSAGES.confirm.failures[code] : undefined;
  return known ?? sharedFailureText(kind, code, apiMessage);
}
