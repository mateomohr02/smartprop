import type {
  ContractLineKind,
  DepositStatus,
  FeeBase,
  LateFeeDestination,
  LeaseIndexType,
  LeaseRegime,
  LeaseStatus,
  TerminationReason,
} from "@smartprop/shared";
import type { CallFailureKind } from "@/lib/api/server/action-call";

/** Textos de interfaz de contratos de locacion (G4 y G5). El panel todavia no usa una libreria de i18n. */

export const REGIME_LABELS: Record<LeaseRegime, string> = {
  law27551: "Ley 27.551 (ajuste anual por ICL)",
  law27737: "Ley 27.737 (ajuste cuatrimestral por ICL)",
  dnu70_2023: "DNU 70/2023 (libre)",
};

export const INDEX_LABELS: Record<LeaseIndexType, string> = {
  icl: "ICL",
  ipc: "IPC",
  none: "Monto fijo (sin ajuste)",
};

export const STATUS_LABELS: Record<LeaseStatus, string> = {
  draft: "Borrador",
  active: "Vigente",
  ended: "Finalizado",
  terminated: "Rescindido",
};

export const STATUS_TONES = {
  draft: "muted",
  active: "ok",
  ended: "neutral",
  terminated: "err",
} as const satisfies Record<LeaseStatus, string>;

export const DEPOSIT_LABELS: Record<DepositStatus, string> = {
  none: "Sin depósito",
  pending: "Pendiente de recibir",
  held: "Recibido",
  returned: "Devuelto",
};

export const TERMINATION_LABELS: Record<TerminationReason, string> = {
  mutual_agreement: "Acuerdo de las partes",
  lessee_request: "Pedido del inquilino",
  lessor_request: "Pedido del propietario",
  breach: "Incumplimiento",
  other: "Otro motivo",
};

export const LINE_KIND_LABELS: Record<ContractLineKind, string> = {
  expenses: "Expensas",
  utilities: "Servicios",
  charge: "Otro cargo",
  discount: "Descuento",
};

export const FEE_BASE_LABELS: Record<FeeBase, string> = {
  rent: "Sobre el alquiler",
  owner_collected: "Sobre todo lo que se le acredita al propietario",
};

export const LATE_FEE_DESTINATION_LABELS: Record<LateFeeDestination, string> = {
  owner: "Al propietario",
  agency: "A la inmobiliaria",
};

export const WIZARD_STEPS = [
  { step: 1, label: "Inmueble y partes" },
  { step: 2, label: "Plazo y monto" },
  { step: 3, label: "Ajuste" },
  { step: 4, label: "Punitorios y honorarios" },
  { step: 5, label: "Depósito y cargos" },
  { step: 6, label: "Revisión" },
] as const;
export type WizardStep = (typeof WIZARD_STEPS)[number]["step"];

export const MESSAGES = {
  list: {
    title: "Contratos",
    newButton: "Nuevo contrato",
    searchLabel: "Buscar",
    searchPlaceholder: "Inmueble o inquilino",
    statusLabel: "Estado",
    allStatuses: "Todos los estados",
    filterButton: "Filtrar",
    clearFilters: "Quitar filtros",
    filteredByLessee: "Mostrando solo los contratos de una persona como inquilino.",
    emptyTitle: "Todavía no cargaste contratos",
    emptyText: "Armá el primero en unos pasos: elegís el inmueble, el inquilino y las condiciones.",
    emptyCta: "Cargar el primer contrato",
    noResultsTitle: "No hay contratos con esos filtros",
    noResultsText: "Probá con otra búsqueda o quitá los filtros.",
    loading: "Cargando contratos…",
    errorTitle: "No pudimos cargar los contratos",
    errorText: "Probá de nuevo en unos minutos.",
    retry: "Reintentar",
    previous: "Anterior",
    next: "Siguiente",
    page: (page: number, total: number) => `Página ${page} de ${total}`,
    total: (n: number) => (n === 1 ? "1 contrato" : `${n} contratos`),
    lockedTitle: "La gestión de alquileres no está incluida en tu plan",
    lockedText: "Pedí el módulo de gestión para cargar contratos, cobrar y liquidar.",
    columns: {
      number: "N.º",
      property: "Inmueble",
      lessee: "Inquilino",
      term: "Vigencia",
      rent: "Alquiler",
      status: "Estado",
    },
    until: "hasta",
  },
  detail: {
    back: "Contratos",
    notFoundTitle: "No encontramos este contrato",
    notFoundText: "Puede que se haya eliminado o que el enlace no sea correcto.",
    notFoundCta: "Volver a contratos",
    statementLink: "Ver cuenta corriente",
    loading: "Cargando el contrato…",
    summary: "Resumen",
    parties: "Partes",
    property: "Inmueble",
    lessee: "Inquilino",
    guarantors: "Garantes",
    noGuarantors: "Sin garantes.",
    owners: "Propietarios al firmar",
    ownersNote:
      "Quedan fijos al activar el contrato. Para cambiarlos hay que rescindir y firmar uno nuevo.",
    ownersDraftNote: "Se copiaron del inmueble. Quedan fijos al activar el contrato.",
    noOwners: "Sin propietarios cargados.",
    terms: "Condiciones",
    term: "Plazo",
    regime: "Régimen",
    index: "Índice de ajuste",
    adjustEvery: "Ajuste cada",
    months: (n: number) => (n === 1 ? "1 mes" : `${n} meses`),
    lag: "Desfase del índice",
    lagMonths: (n: number) => (n === 1 ? "1 mes" : `${n} meses`),
    lagDays: (n: number) => (n === 1 ? "1 día" : `${n} días`),
    baseRent: "Alquiler inicial",
    currentRent: "Alquiler vigente",
    dueDay: "Vence el día",
    lateFee: "Punitorios por día",
    lateFeeTo: "Punitorios para",
    adminFee: "Honorarios de administración",
    adminFeeBase: "Base de los honorarios",
    notifyLessee: "Avisar al inquilino de cada ajuste",
    yes: "Sí",
    no: "No",
    none: "—",
    firstInstallment: "Primera cuota",
    activatedAt: "Activado el",
    terminatedOn: "Rescindido el",
    terminationReason: "Motivo",
    lines: "Cargos programados",
    noLines: "Sin cargos programados.",
    variableAmount: "Monto variable (se carga cada mes)",
    fromTo: (from: string, to: string | null) => (to ? `${from} a ${to}` : `desde ${from}`),
    deposit: "Depósito en garantía",
    depositNone: "Este contrato no tiene depósito en garantía.",
    depositPendingNote: "Todavía no se recibió. Registralo cuando el inquilino lo entregue.",
    depositHeldNote: "Está en una caja de fondos de terceros hasta que se devuelva.",
    depositReturnedNote: "Ya se devolvió.",
    depositReceive: "Registrar recepción",
    depositReturn: "Devolver depósito",
    draftBanner: "Es un borrador: todavía no genera cuotas ni se puede cobrar.",
    editDraft: "Seguir editando",
    deleteDraft: "Eliminar borrador",
    deleteTitle: "¿Eliminar el borrador?",
    deleteText: "Se borra el contrato y sus datos. No se puede deshacer.",
    deleteConfirm: "Eliminar",
    activate: "Activar contrato",
    terminate: "Rescindir contrato",
    agentNote:
      "Tu rol puede armar borradores. Activar, rescindir, el depósito y borrar los hace el dueño o un administrador.",
    errorTitle: "No pudimos cargar el contrato",
    errorText: "Probá de nuevo en unos minutos.",
    retry: "Reintentar",
    actionDone: {
      activated: "El contrato quedó activo. Los propietarios al firmar ya no se pueden cambiar.",
      terminated: "El contrato quedó rescindido.",
      deleted: "El borrador se eliminó.",
      depositReceived: "Registramos la recepción del depósito.",
      depositReturned: "Registramos la devolución del depósito.",
    },
  },
  activate: {
    title: "Activar el contrato",
    intro:
      "Al activarlo, los propietarios al firmar quedan fijos y se generan las cuotas desde el primer período.",
    firstPeriod: "Primera cuota (mes)",
    firstPeriodHint:
      "Dejalo vacío para usar el mes de inicio o el mes actual, el que sea posterior.",
    depositReceived: "El depósito ya lo recibí",
    depositAccount: "Caja donde se recibió",
    depositAccountHint: "Tiene que ser una caja de fondos de terceros en la moneda del contrato.",
    depositDate: "Fecha de recepción",
    submit: "Activar",
    cancel: "Cancelar",
    working: "Activando…",
  },
  terminate: {
    title: "Rescindir el contrato",
    intro: "Se corta el contrato en la fecha elegida. No se puede deshacer.",
    date: "Fecha de rescisión",
    reason: "Motivo",
    submit: "Rescindir",
    working: "Rescindiendo…",
    cancel: "Cancelar",
  },
  deposit: {
    receiveTitle: "Registrar recepción del depósito",
    returnTitle: "Devolver el depósito",
    account: "Caja de fondos de terceros",
    accountHint: "Solo se puede mover con una caja de terceros en la moneda del contrato.",
    chooseAccount: "Elegí una caja",
    noAccounts: "No hay cajas de terceros en esta moneda.",
    createAccount: "Cargarla en Caja y bancos",
    accountsUnavailable:
      "No pudimos leer las cajas. Probá de nuevo o cargá la caja desde Caja y bancos.",
    receivedOn: "Fecha de recepción",
    returnedOn: "Fecha de devolución",
    toLessee: "Se devuelve al inquilino",
    toOwners: "Se retiene para los propietarios (daños)",
    splitHint: (total: string) => `Entre los dos tienen que sumar el depósito completo: ${total}.`,
    splitMismatch: (total: string) => `Los dos importes tienen que sumar ${total}.`,
    confirmReceiveText: (amount: string) =>
      `Vas a registrar la recepción de ${amount}. Queda como fondos de terceros hasta devolverlo.`,
    confirmReturnText: (amount: string) =>
      `Vas a devolver ${amount} del depósito. Esta operación genera un asiento y no se puede editar.`,
    submitReceive: "Registrar recepción",
    submitReturn: "Devolver",
    working: "Enviando…",
    retryNote:
      "Si la conexión falló, podés reintentar: la operación no se duplica aunque se haya enviado.",
    cancel: "Cancelar",
  },
  wizard: {
    newTitle: "Nuevo contrato",
    editTitle: "Seguir con el borrador",
    stepsLabel: "Pasos",
    back: "Contratos",
    next: "Guardar y seguir",
    previous: "Anterior",
    saveDraft: "Guardar borrador",
    saved: "Guardamos el borrador.",
    working: "Guardando…",
    finish: "Ver el contrato",
    draftNote:
      "El borrador se guarda cuando terminás el paso 2 y en cada paso siguiente. Hasta entonces no se guardó nada.",
    onlyDraft: "Solo se pueden editar borradores. Este contrato ya no lo es.",
    onlyDraftCta: "Ver el contrato",
    step1: {
      property: "Inmueble",
      propertyHint: "Buscá por dirección. Solo aparecen inmuebles cargados en tu cuenta.",
      propertyPlaceholder: "Escribí la dirección…",
      propertyNoResults: "No encontramos inmuebles con esa búsqueda.",
      propertyLocked:
        "El inmueble de un borrador no se cambia. Para otro inmueble, armá otro contrato.",
      owners: "Propietarios del inmueble",
      noOwners: "Este inmueble no tiene propietarios cargados.",
      noOwnersAction: "Cargalos desde Inmuebles antes de armar el contrato.",
      sharesInvalid:
        "Los porcentajes de los propietarios no suman 100 %. Corregilos desde Inmuebles.",
      activeContract: (until: string) =>
        `Ya tiene un contrato vigente hasta ${until}. Solo se podrá activar si las fechas no se superponen.`,
      lessee: "Inquilino",
      lesseeHint: "Buscá por nombre o documento. Si no está cargado, creá la persona primero.",
      lesseePlaceholder: "Escribí el nombre…",
      lesseeNoResults: "No encontramos personas con esa búsqueda.",
      createPerson: "Crear una persona nueva",
      guarantors: "Garantes (opcional)",
      guarantorsHint: "Hasta 10. Buscá a cada persona y agregala.",
      guarantorPlaceholder: "Buscar un garante…",
      remove: (name: string) => `Quitar a ${name}`,
      searchFailed: "No pudimos buscar. Probá de nuevo.",
    },
    step2: {
      startDate: "Inicio",
      endDate: "Fin",
      currency: "Moneda",
      baseRent: "Alquiler inicial (mensual)",
      baseRentHint: "Usá punto para los miles y coma para los decimales (145.000,50).",
      dueDay: "Día de vencimiento",
      dueDayHint: "Del 1 al 28, así existe en todos los meses.",
    },
    step3: {
      regime: "Régimen del contrato",
      index: "Índice de ajuste",
      adjustEvery: "Ajustar cada",
      adjustEveryFixed: (n: number) => `El régimen fija el ajuste cada ${n} meses.`,
      adjustEveryNone: "Sin índice no hay ajuste.",
      lagMonths: "Desfase del IPC (meses)",
      lagMonthsHint: "De 0 a 3. Por defecto 2: el ajuste usa el IPC de hace 2 meses.",
      lagDays: "Desfase del ICL (días)",
      lagDaysHint: "De 0 a 31. Por defecto 0.",
      notify: "Avisar al inquilino de cada ajuste por email",
      monthsOption: (n: number) => (n === 1 ? "1 mes" : `${n} meses`),
    },
    step4: {
      lateFee: "Punitorios por día de atraso (%)",
      lateFeeHint: "De 0 a 1 %. Por ejemplo 0,10. Con 0 no se cobran.",
      lateFeeTo: "Los punitorios van",
      adminFee: "Honorarios de administración (%)",
      adminFeeHint: "De 0 a 25 %. Con 0 no se cobran.",
      adminFeeBase: "Los honorarios se calculan",
    },
    step5: {
      deposit: "Depósito en garantía",
      depositHint: "Dejalo vacío si no hay depósito. Se registra cuando el inquilino lo entrega.",
      lines: "Cargos programados",
      linesHint: "Expensas, servicios u otros cargos que se suman a la cuota. Hasta 30.",
      add: "Agregar un cargo",
      remove: (n: number) => `Quitar el cargo ${n}`,
      kind: "Tipo",
      description: "Descripción",
      amount: "Monto",
      amountHint: "Vacío = variable: se carga cada mes (por ejemplo, las expensas).",
      from: "Desde",
      to: "Hasta (opcional)",
      empty: "Sin cargos programados.",
    },
    step6: {
      title: "Revisá el borrador",
      text: "Revisá los datos. Después podés seguir editando, adjuntar los documentos o activar el contrato.",
      documents: "Documentos del contrato",
      activateNote: "Activar lo hace el dueño o un administrador desde la ficha del contrato.",
    },
  },
  failures: {
    forbidden: "Tu rol no puede hacer esta acción. Pedíselo al dueño o a un administrador.",
    notFound: "No encontramos lo que buscabas. Puede que se haya eliminado.",
    rateLimited: "Hiciste muchos intentos seguidos. Esperá un momento y probá de nuevo.",
    feature: "Tu plan no incluye la gestión de alquileres.",
    unavailable: "No pudimos conectarnos. Revisá tu conexión y probá de nuevo.",
    unknown: "Ocurrió un error inesperado. Probá de nuevo.",
    conflict: "La operación no se pudo completar.",
    validation: "Revisá los datos ingresados.",
  },
} as const;

/** Textos de los codigos de dominio de la API, en lenguaje claro. Se decide por el codigo, nunca por el texto de la API. */
const CODE_TEXTS: Record<string, string> = {
  CONTRACT_OVERLAP:
    "Hay otro contrato activo en este inmueble que se superpone con esas fechas. Revisá las fechas o finalizá el otro contrato.",
  LEASE_REGIME_MISMATCH:
    "El régimen elegido no admite ese índice o esa periodicidad de ajuste. Cambiá el régimen o el ajuste.",
  OWNERS_REQUIRED:
    "El inmueble no tiene propietarios cargados. Cargalos desde Inmuebles y volvé a intentar.",
  OWNER_SHARES_INVALID: "Los porcentajes de los propietarios tienen que sumar exactamente 100 %.",
  CASH_ACCOUNT_CUSTODY_INVALID:
    "El depósito en garantía solo se mueve con una caja de fondos de terceros. Elegí otra caja.",
  CURRENCY_MISMATCH: "La caja elegida tiene una moneda distinta a la del contrato.",
  INSUFFICIENT_THIRD_PARTY_FUNDS:
    "La caja no tiene fondos de terceros suficientes para devolver el depósito. Cargá o traspasá fondos y reintentá.",
  ACCOUNT_INACTIVE: "La caja elegida está inactiva. Elegí otra.",
  AMOUNT_LIMIT_EXCEEDED: "El importe supera el tope permitido para esta moneda.",
  BACKDATE_NOT_ALLOWED: "La fecha no es válida: no puede ser futura ni demasiado antigua.",
  IDEMPOTENCY_CONFLICT:
    "Ya enviamos otra operación distinta con esta misma clave. Cerrá la ventana, abrila de nuevo y reintentá.",
  INVALID_TRANSITION:
    "El contrato cambió de estado y esta acción ya no corresponde. Actualizá la pantalla.",
  PERSON_DUPLICATE: "Ya existe una persona con ese documento.",
  DOCUMENT_TOO_LARGE: "El archivo pesa más de 10 MB. Probá con uno más liviano.",
  DOCUMENT_TYPE_NOT_ALLOWED: "El archivo tiene que ser un PDF, una foto JPEG o una imagen PNG.",
  DOCUMENT_NOT_AVAILABLE: "El documento todavía no está disponible o ya se borró.",
  STORAGE_NOT_CONFIGURED:
    "El almacenamiento de documentos todavía no está configurado en tu cuenta. Avisale a Smart Business.",
  SERVICE_UNAVAILABLE:
    "El servicio no está disponible en este momento. Probá de nuevo en unos minutos.",
};

/** `true` si el codigo de dominio tiene un texto propio. */
export function hasCodeText(code: string | undefined): boolean {
  return code !== undefined && code in CODE_TEXTS;
}

/** Texto para el usuario de un fallo de la API. */
export function failureText(
  kind: CallFailureKind,
  code: string | undefined,
  apiMessage: string,
): string {
  if (code !== undefined && CODE_TEXTS[code]) return CODE_TEXTS[code];
  const failures = MESSAGES.failures;
  switch (kind) {
    case "forbidden":
      return failures.forbidden;
    case "not_found":
      return failures.notFound;
    case "rate_limited":
      return failures.rateLimited;
    case "feature":
      return failures.feature;
    case "unavailable":
      return failures.unavailable;
    case "conflict":
    case "validation":
      return apiMessage || failures[kind];
    case "unknown":
      return failures.unknown;
  }
}

/** `true` si repetir el mismo envio tiene sentido (la operacion pudo no llegar a la API). */
export function isRetryable(kind: CallFailureKind): boolean {
  return kind === "unavailable" || kind === "unknown" || kind === "rate_limited";
}
