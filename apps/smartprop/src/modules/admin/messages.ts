import type {
  ChecklistItemStatus,
  DeploymentStatus,
  EmailDomainStatus,
  ErrorLogStatus,
  ErrorSource,
  FeatureKey,
  HealthLevel,
  HealthSignal,
  OnboardingChecklistGroup,
  OnboardingRunStatus,
  OnboardingStep,
  OnboardingStepStatus,
  OutboxJobType,
  PlanSlug,
  SubscriptionStatus,
  TenantFeatureSource,
  TenantStatus,
} from "@smartprop/shared";
import type { CallFailureKind } from "@/lib/api/server/action-call";

/** Textos de interfaz del backoffice del superadmin (B1, B2, B3). El panel todavia no usa una libreria de i18n. */

export const TENANT_STATUS_LABELS: Record<TenantStatus, string> = {
  provisioning: "En alta",
  active: "Activa",
  past_due: "Pago vencido",
  blocked: "Panel bloqueado",
  site_suspended: "Sitio suspendido",
  canceled: "Cancelada",
  purged: "Eliminada",
};

export const TENANT_STATUS_TONES: Record<TenantStatus, "ok" | "warn" | "err" | "muted"> = {
  provisioning: "muted",
  active: "ok",
  past_due: "warn",
  blocked: "err",
  site_suspended: "err",
  canceled: "muted",
  purged: "muted",
};

export const PLAN_LABELS: Record<PlanSlug, string> = {
  base: "Base",
  premium: "Premium",
  pro: "Pro",
  full: "Full",
};

export const SUBSCRIPTION_STATUS_LABELS: Record<SubscriptionStatus, string> = {
  active: "Activa",
  past_due: "Pago vencido",
  canceled: "Cancelada",
};

export const HEALTH_LABELS: Record<HealthLevel, string> = {
  ok: "Sana",
  warning: "Atención",
  critical: "Crítica",
};

export const HEALTH_TONES: Record<HealthLevel, "ok" | "warn" | "err"> = {
  ok: "ok",
  warning: "warn",
  critical: "err",
};

export const HEALTH_SIGNAL_LABELS: Record<HealthSignal, string> = {
  open_errors: "Tiene errores abiertos",
  failed_jobs: "Tiene envíos fallidos",
  deployment_failed: "El último despliegue falló",
  onboarding_failed: "Un paso del onboarding falló",
  email_unverified:
    "El dominio de email no está verificado (los avisos salen del dominio de respaldo)",
};

export const DEPLOYMENT_STATUS_LABELS: Record<DeploymentStatus, string> = {
  pending: "Pendiente",
  deploying: "Desplegando",
  verifying: "Verificando",
  succeeded: "Correcto",
  failed: "Falló",
  rolled_back: "Revertido",
};

export const EMAIL_DOMAIN_LABELS: Record<EmailDomainStatus, string> = {
  verified: "Verificado",
  unverified: "Sin verificar",
};

export const FEATURE_LABELS: Record<FeatureKey, string> = {
  blog: "Blog",
  i18n: "Segundo idioma",
  "metrics.segmented": "Métricas segmentadas",
  "metrics.funnel": "Embudo y tiempos de respuesta",
  "search.unmet.full": "Búsquedas sin resultado (detalle completo)",
  management: "Gestión inmobiliaria",
  "market.report": "Informe de mercado",
  "visitor.alerts": "Alertas para visitantes",
  ai: "Inteligencia artificial",
  "custom.priority": "Prioridad en desarrollos a medida",
};

export const FEATURE_SOURCE_LABELS: Record<TenantFeatureSource, string> = {
  plan: "Del plan",
  addon: "Complemento contratado",
  custom: "A medida",
};

export const ONBOARDING_STEP_LABELS: Record<OnboardingStep, string> = {
  create_tenant: "Crear la inmobiliaria",
  create_site: "Crear la configuración del sitio",
  generate_secrets: "Generar las claves del sitio",
  upload_assets: "Subir imágenes a Cloudinary",
  invite_owner: "Invitar al titular",
  create_vercel_project: "Crear el proyecto de Vercel",
  set_env_vars: "Cargar las variables de entorno",
  deploy_preview: "Desplegar la vista previa protegida",
};

export const ONBOARDING_STEP_STATUS_LABELS: Record<OnboardingStepStatus, string> = {
  pending: "Pendiente",
  running: "En curso",
  succeeded: "Listo",
  failed: "Falló",
};

export const ONBOARDING_RUN_LABELS: Record<OnboardingRunStatus, string> = {
  pending: "Sin empezar",
  running: "En curso",
  failed: "Con un paso fallido",
  succeeded: "Terminado",
};

export const CHECKLIST_GROUP_LABELS: Record<OnboardingChecklistGroup, string> = {
  dns: "DNS y dominio",
  email: "Email desde el dominio de la inmobiliaria",
  search_console: "Search Console",
  review: "Revisión del cliente",
};

export const CHECKLIST_STATUS_LABELS: Record<ChecklistItemStatus, string> = {
  pending: "Pendiente",
  done: "Hecho",
  not_applicable: "No aplica",
};

export const ERROR_SOURCE_LABELS: Record<ErrorSource, string> = {
  api: "API",
  site: "Sitio",
  panel: "Panel",
};

export const ERROR_STATUS_LABELS: Record<ErrorLogStatus, string> = {
  open: "Abierto",
  resolved: "Resuelto",
};

export const OUTBOX_TYPE_LABELS: Record<OutboxJobType, string> = {
  email: "Email",
  revalidate: "Actualización del sitio",
  admin_alert: "Aviso al superadmin",
  export: "Preparación de una exportación",
  management_import: "Importación de gestión",
};

export const EXPORT_DATASET_LABELS = {
  properties: "Propiedades",
  listings: "Publicaciones",
  leads: "Leads",
  posts: "Notas del blog",
} as const;

export const EXPORT_STATUS_LABELS = {
  requested: "Pedida",
  processing: "En proceso",
  ready: "Lista",
  failed: "Falló",
  expired: "Vencida",
} as const;

export const MESSAGES = {
  export: {
    title: "Exportación de datos",
    link: "Exportación de datos",
    intro:
      "CSV de los datos de esta inmobiliaria. Cada descarga pide tu código 2FA, la dirección dura 15 minutos y hay un máximo de 3 descargas por pedido. Solo puede haber un pedido activo.",
    requestTitle: "Pedir una exportación",
    datasets: "Datos a exportar",
    request: "Pedir exportación",
    requesting: "Pidiendo…",
    requested: "Exportación pedida. El archivo se prepara en segundo plano.",
    activeConflict:
      "Ya hay una exportación en curso o lista para esta inmobiliaria. Seguí ese pedido antes de pedir otra.",
    notAllowed: "Esta inmobiliaria ya no admite exportaciones (datos anonimizados).",
    listTitle: "Pedidos",
    empty: "Todavía no hay pedidos de exportación.",
    remaining: (left: number, limit: number) =>
      left === 1 ? `Queda 1 descarga de ${limit}` : `Quedan ${left} descargas de ${limit}`,
    limitReached: "Se alcanzó el máximo de descargas de este pedido. Pedí una nueva exportación.",
    requestedAt: "Pedido",
    readyAt: "Lista desde",
    expiresAt: "El archivo vence",
    refresh: "Actualizar estado",
    waiting: "El archivo todavía se está preparando. Actualizá en unos instantes.",
    failedText: "La exportación falló. Pedí una nueva.",
    expiredText: "El archivo venció. Pedí una nueva exportación.",
    errorTitle: "No pudimos cargar la exportación",
    download: "Descargar",
    downloadTitle: "Descargar la exportación",
    downloadIntro:
      "Ingresá el código de 6 dígitos de tu app de verificación. Se pide en cada descarga y hay un máximo de 3 por pedido.",
    code: "Código de verificación",
    codeHint: "6 dígitos",
    confirm: "Obtener enlace",
    getting: "Verificando…",
    ready: "Enlace listo. Vence en 15 minutos.",
    open: "Abrir la descarga",
    badCode: "El código es incorrecto o ya se usó. Esperá al próximo código y probá de nuevo.",
    unavailable:
      "La exportación ya no está disponible para descargar: venció el archivo o dejó de estar lista. Pedí una nueva.",
    rateLimited: "Demasiados intentos de código. Esperá un momento y probá de nuevo.",
  },
  common: {
    retry: "Reintentar",
    cancel: "Cancelar",
    save: "Guardar",
    saving: "Guardando…",
    back: "Volver",
    none: "—",
    yes: "Sí",
    no: "No",
    total: (n: number) => (n === 1 ? "1 resultado" : `${n} resultados`),
    page: (page: number, total: number) => `Página ${page} de ${total}`,
    previous: "Anterior",
    next: "Siguiente",
    pagination: "Paginación",
    filter: "Filtrar",
    clearFilters: "Quitar filtros",
    loading: "Cargando…",
    errorTitle: "No pudimos cargar esta pantalla",
    errorText: "Hubo un problema al consultar los datos. Probá de nuevo en un momento.",
    notFoundTitle: "No encontramos esa inmobiliaria",
    notFoundText: "No existe o ya no está disponible.",
    backToTenants: "Volver a Inmobiliarias",
    noteLabel: "Nota (queda en la auditoría)",
    noteHint: "Explicá el motivo: queda registrado junto con tu usuario.",
  },
  failures: {
    forbidden: "No tenés permiso para esta acción.",
    notFound: "No encontramos el recurso. Puede que ya no exista.",
    rateLimited: "Hiciste demasiadas acciones seguidas. Esperá un momento y probá de nuevo.",
    feature: "Esta funcionalidad no está incluida en el plan de la inmobiliaria.",
    unavailable: "No pudimos conectarnos con el servidor. Probá de nuevo en un momento.",
    unknown: "Ocurrió un error inesperado. Probá de nuevo.",
    invalidTransition: "El estado ya cambió. Recargá la pantalla para ver el estado actual.",
    conflict: "Los datos cambiaron mientras los editabas. Recargá la pantalla y volvé a intentar.",
  },
  tenants: {
    title: "Inmobiliarias",
    newButton: "+ Alta (genera comando onboard)",
    searchLabel: "Buscar",
    searchPlaceholder: "Identificador, nombre o dominio",
    statusLabel: "Estado",
    allStatuses: "Todos los estados",
    planLabel: "Plan",
    allPlans: "Todos los planes",
    waveLabel: "Tanda",
    allWaves: "Todas las tandas",
    emailLabel: "Email del dominio",
    allEmail: "Todos",
    wave0: "0 · piloto",
    wave1: "1",
    columns: {
      tenant: "Inmobiliaria",
      plan: "Plan",
      status: "Estado",
      domain: "Dominio",
      email: "Email",
      version: "Versión",
      wave: "Tanda",
      actions: "Acciones",
    },
    noPlan: "Sin suscripción (piloto)",
    noDomain: "Sin dominio",
    noVersion: "—",
    editSite: "Editar sitio",
    viewDetail: "Ver detalle",
    viewOnboarding: "Ver onboarding",
    onboardingProgress: (done: number, total: number) => `Onboarding ${done}/${total}`,
    emptyTitle: "Todavía no hay inmobiliarias",
    emptyText:
      "Creá la primera con el botón de alta: te mostramos el comando para ejecutar el onboarding.",
    noResultsTitle: "No hay inmobiliarias con esos filtros",
    noResultsText: "Probá con otra búsqueda o quitá los filtros.",
    errorTitle: "No pudimos cargar las inmobiliarias",
    invalidParams: "Algunos filtros de la dirección no son válidos y se ignoraron.",
  },
  create: {
    title: "Alta de inmobiliaria",
    intro:
      "Se crea la inmobiliaria en estado «En alta». El titular se invita desde el comando de onboarding: acá no se cargan datos de personas.",
    slug: "Identificador",
    slugHint: "Minúsculas, números y guiones. Nombra el proyecto de Vercel y no se puede cambiar.",
    domain: "Dominio propio",
    domainHint: "Ej. inmobiliariamohr.com.ar (sin https:// ni www).",
    timezone: "Zona horaria",
    wave: "Tanda de liberación",
    waveHint: "0 es piloto (sigue main); 1 es el resto (sigue release).",
    legalName: "Razón social",
    cuit: "CUIT",
    brokerLicense: "Matrícula del corredor",
    optional: "Opcional",
    submit: "Crear inmobiliaria",
    submitting: "Creando…",
    createdTitle: "Inmobiliaria creada",
    createdText: "Ejecutá este comando en tu terminal para correr el onboarding:",
    copy: "Copiar comando",
    copied: "Comando copiado",
    copyFailed: "No pudimos copiar. Seleccioná el texto y copialo a mano.",
    openDetail: "Abrir la inmobiliaria",
    close: "Cerrar",
    ownerNote:
      "El email del titular va como argumento del comando; el backoffice no lo guarda ni lo muestra.",
  },
  detail: {
    back: "Inmobiliarias",
    siteLink: "Editar sitio",
    onboardingLink: "Onboarding y checklist",
    domainOpen: (domain: string) => `Abrir ${domain}`,
    waveLine: (wave: number, branch: string) =>
      `Tanda ${wave}${wave === 0 ? " (piloto)" : ""} · rama ${branch}`,
    createdAt: "Alta",
    timezone: "Zona horaria",
    errorTitle: "No pudimos cargar la inmobiliaria",
    reasonAdmin: "Limitada a mano por el superadmin.",
    accessTitle: "Qué ve el cliente",
    panelAccess: {
      full: "Panel completo",
      payment_only: "Solo la pantalla de pago",
      none: "Sin acceso",
    },
    siteAccess: {
      online: "Sitio en línea",
      suspended: "Sitio suspendido",
      not_live: "Sitio todavía sin publicar",
    },
  },
  subscription: {
    title: "Suscripción",
    exempt: "Piloto exento: no tiene suscripción ni cobro (D24).",
    plan: "Plan",
    status: "Estado de la suscripción",
    cycle: "Ciclo",
    cycles: {
      monthly: "Mensual",
      quarterly: "Trimestral",
      semiannual: "Semestral",
      annual: "Anual",
    },
    providers: { mercadopago: "Mercado Pago" },
    price: "Precio",
    provider: "Medio de pago",
    periodEnd: "Cubierta hasta",
    noPeriod: "Sin ciclo",
    noticePastDue: "Pago vencido: el panel se bloquea si no se regulariza.",
    noticeBlocked: "Panel bloqueado por falta de pago.",
    noticeSuspended: "Sitio suspendido por falta de pago.",
    noticeCanceled: "Suscripción cancelada.",
    until: (day: string) => `Fecha límite: ${day}`,
  },
  health: {
    title: "Salud",
    openErrors: "Errores abiertos",
    failedJobs: "Envíos fallidos",
    lastDeployment: "Último despliegue",
    allGood: "Sin señales de alerta.",
    reviewErrors: "Ver errores",
  },
  deployment: {
    title: "Despliegue",
    none: "Todavía no hay despliegues registrados.",
    version: "Versión de la plantilla",
    status: "Estado",
    branch: "Rama",
    finished: "Terminó",
    running: "En curso",
  },
  site: {
    title: "Sitio",
    published: "Versión publicada",
    publishedAt: "Publicada",
    neverPublished: "Nunca se publicó",
    unpublishedChanges: "Hay cambios sin publicar en el borrador.",
    noChanges: "Sin cambios pendientes.",
  },
  status: {
    title: "Estado de la inmobiliaria",
    intro:
      "Un cambio manual deja el motivo en la auditoría. Los estados por pago los mueve el sistema de suscripciones.",
    current: "Estado actual",
    target: "Nuevo estado",
    noTargets: "No hay cambios manuales disponibles desde este estado.",
    note: "Motivo del cambio",
    noteHint: "Mínimo 10 caracteres. Queda en la auditoría.",
    submit: "Cambiar estado",
    submitting: "Cambiando…",
    confirmTitle: (label: string) => `¿Cambiar el estado a «${label}»?`,
    confirmText: (label: string) =>
      `La inmobiliaria pasa a «${label}». El cambio se aplica enseguida y queda auditado.`,
    confirm: "Sí, cambiar",
    done: "Estado actualizado.",
    blockedTitle: "No se puede activar todavía",
    blockedIntro: "Falta resolver lo siguiente antes de activar:",
    toLabels: {
      active: "Activa",
      blocked: "Panel bloqueado",
      site_suspended: "Sitio suspendido",
      canceled: "Cancelada",
    },
    cancelWarning:
      "Cancelar es una baja: no se revierte desde acá (se recontrata con un nuevo onboarding).",
    suspendWarning: "El cliente solo verá la pantalla de pago y su sitio dejará de mostrarse.",
  },
  features: {
    title: "Funcionalidades",
    intro:
      "Las del plan vienen de la suscripción. Podés sumar complementos o funcionalidades a medida; no se pueden quitar las del plan.",
    fromPlan: "Incluida en el plan",
    enabled: "Activa",
    source: "Origen",
    effective: "Funcionalidades activas ahora",
    none: "Ninguna",
    submit: "Guardar funcionalidades",
    done: "Funcionalidades actualizadas.",
    unchanged: "No hay cambios para guardar.",
  },
  email: {
    title: "Remitente de email",
    intro:
      "Los avisos salen del dominio de la inmobiliaria solo cuando está verificado; mientras tanto salen del dominio de respaldo de SmartProp.",
    fromAddress: "Dirección remitente",
    fromAddressHint: "Tiene que ser del dominio de la inmobiliaria.",
    fromName: "Nombre visible",
    replyTo: "Responder a (opcional)",
    submit: "Guardar remitente",
    done: "Remitente actualizado. Si cambió el dominio, vuelve a «Sin verificar».",
    domainStatus: "Estado del dominio de email",
    markVerified: "Marcar como verificado",
    markUnverified: "Marcar como sin verificar",
    verifiedDone: "Estado del dominio actualizado.",
    needsSender: "Primero cargá el remitente.",
    verifyHint:
      "Marcalo como verificado solo cuando el proveedor confirmó DKIM y SPF (checklist de onboarding).",
    confirmVerifyTitle: "¿Marcar el dominio como verificado?",
    confirmVerifyText:
      "Desde ahora los emails de la inmobiliaria salen de su propio dominio. Hacelo solo si el proveedor ya lo verificó.",
    confirm: "Sí, marcar",
  },
  data: {
    title: "Datos de la inmobiliaria",
    intro:
      "El identificador no se edita. Cambiar el dominio o la zona horaria tiene efectos en el sitio y en los días de métricas.",
    domain: "Dominio propio",
    timezone: "Zona horaria",
    wave: "Tanda de liberación",
    legalName: "Razón social",
    cuit: "CUIT",
    brokerLicense: "Matrícula del corredor",
    submit: "Guardar datos",
    done: "Datos actualizados.",
    clearHint: "Dejalo vacío para borrar el dato.",
  },
  onboarding: {
    title: "Onboarding",
    back: "Volver a la inmobiliaria",
    stepsTitle: "Pasos de onboard",
    stepsIntro:
      "El script avanza por pasos y se puede volver a ejecutar: retoma desde el último paso que salió bien, sin duplicar recursos.",
    runs: (n: number) => (n === 1 ? "Se ejecutó 1 vez" : `Se ejecutó ${n} veces`),
    attempts: (n: number) => (n === 1 ? "1 intento" : `${n} intentos`),
    noRunTitle: "Todavía no se ejecutó el onboarding",
    noRunText: "Corré el comando para empezar:",
    command: "Comando",
    failedAt: (step: string) => `Falló en: ${step}`,
    retry: "Marcar los pasos fallidos para reintentar",
    retrying: "Preparando…",
    retryDone: "Listo: volvé a ejecutar el comando para retomar.",
    retryHint: "Después de marcarlos, volvé a ejecutar el comando de onboard.",
    checklistTitle: "Checklist guiada de DNS, email y Search Console",
    checklistIntro:
      "En el MVP-A estos pasos se hacen a mano en cada proveedor. Marcá cada ítem cuando esté listo; la activación de la inmobiliaria exige resolverlos todos.",
    progress: (done: number, total: number) => `${done} de ${total} resueltos`,
    markDone: "Marcar hecho",
    markNotApplicable: "No aplica",
    undo: "Deshacer",
    noteLabel: "Nota",
    notePlaceholder: "Ej. el cliente ya tenía la propiedad verificada",
    notApplicableTitle: "Marcar como «No aplica»",
    notApplicableHint: "Explicá por qué no aplica (mínimo 5 caracteres).",
    confirmNotApplicable: "Marcar «No aplica»",
    doneAt: (when: string) => `Resuelto ${when}`,
    saved: "Checklist actualizada.",
    activationTitle: "Activación",
    activationText:
      "Cuando los pasos de onboard terminen, la checklist esté resuelta y el smoke test esté en verde, activá la inmobiliaria desde el detalle.",
    goActivate: "Ir al cambio de estado",
    errorTitle: "No pudimos cargar el onboarding",
  },
  editor: {
    title: (name: string) => `${name} · sitio`,
    back: "Volver a la inmobiliaria",
    draftBadge: "Borrador sin publicar",
    cleanBadge: "Sin cambios pendientes",
    currentVersion: (v: number) => `Versión publicada: v${v}`,
    neverPublished: "Todavía no se publicó",
    noSiteTitle: "Esta inmobiliaria todavía no tiene configuración de sitio",
    noSiteText: "La crea el script de onboarding (paso «Crear la configuración del sitio»).",
    errorTitle: "No pudimos cargar el editor",
    save: "Guardar borrador",
    saving: "Guardando…",
    saved: "Borrador guardado.",
    publish: "Publicar",
    publishing: "Publicando…",
    publishTitle: "¿Publicar el sitio?",
    publishText:
      "Se crea una versión nueva con el borrador y el sitio se actualiza en unos segundos (se reintenta solo si falla).",
    publishNote: "Nota de la versión (opcional)",
    publishConfirm: "Sí, publicar",
    publishUnsaved: "Guardá el borrador antes de publicar.",
    published: (v: number) =>
      `Versión ${v} publicada. El sitio se está actualizando (se reintenta solo si falla).`,
    preview: "Vista previa",
    previewing: "Generando…",
    previewReady:
      "La vista previa está lista. El enlace vence en unos minutos y sirve una sola vez.",
    previewOpen: "Abrir la vista previa",
    previewUnsaved:
      "La vista previa muestra el borrador guardado. Guardá antes para ver los últimos cambios.",
    previewNote: "Se abre en otra pestaña.",
    conflict:
      "Otra persona guardó el borrador mientras lo editabas. Recargá para ver su versión y volvé a aplicar tus cambios.",
    reload: "Recargar el borrador",
    planIssuesTitle: "Hay secciones que el plan del cliente no incluye",
    planIssuesText: "No se pueden publicar hasta que se desactiven o cambie el plan:",
    fixFields: "Revisá los campos marcados.",
    unsavedWarning: "Tenés cambios sin guardar.",
    versionsTitle: "Versiones",
    versionsEmpty: "Todavía no hay versiones publicadas.",
    versionLine: (v: number) => `v${v}`,
    current: "Vigente",
    rolledBack: (from: number) => `Restaura la v${from}`,
    publishedAt: "Publicada",
    rollback: "Volver a esta versión",
    rollbackTitle: (v: number) => `¿Volver a la versión ${v}?`,
    rollbackText: (v: number) =>
      `Se publica una versión nueva con el contenido de la v${v}. El historial no se reescribe.`,
    rollbackDiscard:
      "El borrador tiene cambios sin publicar: al volver a esa versión se descartan.",
    rollbackConfirm: "Sí, volver",
    rollbackDone: (v: number) => `Listo: la versión ${v} quedó vigente como una versión nueva.`,
    versionsPageLabel: "Versiones publicadas",
    sections: {
      brand: "Marca",
      brandName: "Nombre comercial",
      theme: "Colores y estilo",
      sections: "Secciones de la home",
      sectionsHint: "El orden de la lista es el orden en la home. Usá los botones para moverlas.",
      languages: "Idiomas",
      contact: "Contacto y redes",
      tracking: "Seguimiento (analítica y publicidad)",
      trackingHint: "Si cargás alguno, el sitio muestra el banner de cookies.",
      legal: "Textos legales",
    },
    fields: {
      defaultLocale: "Idioma principal",
      enabledLocales: "Idiomas habilitados",
      phone: "Teléfono",
      phoneHint: "Formato internacional, ej. +5493434123456",
      whatsapp: "WhatsApp",
      address: "Dirección",
      instagram: "Instagram",
      facebook: "Facebook",
      tiktok: "TikTok",
      youtube: "YouTube",
      linkedin: "LinkedIn",
      ga4: "ID de GA4",
      pixel: "ID de Meta Pixel",
      gtm: "ID de GTM",
      fontHeading: "Tipografía de títulos",
      fontBody: "Tipografía del texto",
      radius: "Bordes",
      enabled: "Visible",
      headline: "Titular",
      subheadline: "Subtítulo",
      showSearch: "Mostrar el buscador",
      title: "Título",
      maxItems: "Cantidad a mostrar",
      body: "Texto",
      serviceTitle: "Servicio",
      serviceDescription: "Descripción",
      addService: "Agregar servicio",
      removeService: "Quitar servicio",
      version: "Versión del texto",
      termsTitle: "Términos y condiciones",
      privacyTitle: "Política de privacidad",
      moveUp: "Subir",
      moveDown: "Bajar",
      planLocked: "No incluida en el plan",
      imagesNote:
        "Las imágenes de las secciones (fondo y fotos) se conservan; se cargan con el onboarding.",
    },
    colors: {
      primary: "Primario",
      onPrimary: "Texto sobre primario",
      secondary: "Secundario",
      onSecondary: "Texto sobre secundario",
      background: "Fondo",
      foreground: "Texto",
      surface: "Fondo de secciones",
      tertiary: "Terciario",
      onTertiary: "Texto sobre terciario",
      contrast: "Contraste",
      onContrast: "Texto sobre contraste",
    },
    contrastOk: "Contraste correcto",
    contrastFail: (ratio: string) => `Contraste ${ratio}:1, el mínimo es 4,5:1`,
    fonts: {
      system: "Del sistema",
      inter: "Inter",
      montserrat: "Montserrat",
      poppins: "Poppins",
      lora: "Lora",
      "playfair-display": "Playfair Display",
      "plus-jakarta-sans": "Plus Jakarta Sans",
      manrope: "Manrope",
    },
    radii: { none: "Sin redondeo", sm: "Chico", md: "Medio", lg: "Grande" },
    locales: { es: "Español", pt: "Portugués", en: "Inglés" },
    sectionTypes: {
      hero: "Hero",
      featured_listings: "Destacadas",
      services: "Servicios",
      about: "Quiénes somos",
      blog_latest: "Del blog",
    },
  },
  review: {
    title: "Revisión y errores",
    locations: {
      title: "Ubicaciones pendientes",
      intro: "Barrios propuestos por una inmobiliaria. Solo ella los ve hasta que los aprobás.",
      columns: {
        name: "Barrio",
        locality: "Localidad",
        by: "Cargado por",
        similar: "Parecidos",
        actions: "Acciones",
      },
      noTenant: "—",
      noSimilar: "Sin parecidos",
      approve: "Aprobar",
      correct: "Corregir",
      merge: (name: string) => `Fusionar con «${name}»`,
      emptyTitle: "No hay ubicaciones pendientes",
      emptyText: "Cuando una inmobiliaria proponga un barrio nuevo aparece acá.",
      errorTitle: "No pudimos cargar las ubicaciones pendientes",
      approved: "Barrio aprobado.",
      corrected: "Nombre corregido. El barrio sigue pendiente: aprobalo cuando esté bien.",
      merged: "Barrios fusionados.",
      alreadyReviewed: "Otra persona ya revisó este barrio. Actualizamos la lista.",
      correctTitle: "Corregir el nombre del barrio",
      correctLabel: "Nombre corregido",
      correctSubmit: "Guardar nombre",
      mergeTitle: (source: string, target: string) => `Fusionar «${source}» con «${target}»`,
      mergeText:
        "Las publicaciones que usan el barrio pasan al destino y el nombre viejo queda como alias. No se puede deshacer.",
      mergeConfirm: "Sí, fusionar",
      reassigned: (n: number) => (n === 1 ? "1 registro reasignado" : `${n} registros reasignados`),
    },
    errors: {
      title: "Errores",
      intro: "Agrupados por huella: el contador sube en vez de crear filas nuevas.",
      searchLabel: "Buscar",
      searchPlaceholder: "Tipo, mensaje o ruta",
      statusLabel: "Estado",
      sourceLabel: "Aplicación",
      allSources: "Todas",
      tenantLabel: "Inmobiliaria",
      allTenants: "Todas",
      fromLabel: "Última vez desde",
      toLabel: "Última vez hasta",
      noTenant: "Sin inmobiliaria",
      columns: {
        error: "Error",
        app: "App",
        tenant: "Inmobiliaria",
        count: "Veces",
        last: "Última vez",
        actions: "Acciones",
      },
      noCount: "Sin conteo",
      viewStack: "Ver stack",
      resolve: "Resolver",
      reopen: "Reabrir",
      emptyTitle: "No hay errores",
      emptyText: "Cuando algo falle en la API, el sitio o el panel, aparece acá.",
      noResultsTitle: "No hay errores con esos filtros",
      noResultsText: "Probá con otro filtro.",
      errorTitle: "No pudimos cargar los errores",
    },
    errorDetail: {
      title: "Detalle del error",
      back: "Volver a errores",
      type: "Tipo",
      message: "Mensaje",
      fingerprint: "Huella",
      route: "Ruta",
      release: "Versión desplegada",
      browser: "Navegador",
      first: "Primera vez",
      last: "Última vez",
      count: "Veces",
      tenant: "Inmobiliaria",
      stack: "Stack (sin datos personales)",
      noStack: "No hay stack registrado.",
      lastChange: "Último cambio de estado",
      resolveTitle: "Marcar como resuelto",
      reopenTitle: "Reabrir",
      resolve: "Marcar como resuelto",
      reopen: "Reabrir el error",
      resolved: "Error resuelto.",
      reopened: "Error reabierto.",
      note: "Nota",
      noteHint: "Mínimo 5 caracteres. Queda en la auditoría.",
      notFoundTitle: "No encontramos ese error",
      notFoundText: "Puede que ya haya vencido su retención.",
      errorTitle: "No pudimos cargar el error",
      redactedNote: "El mensaje y el stack ya vienen sin datos personales ni claves.",
    },
    outbox: {
      title: "Envíos fallidos (outbox)",
      intro:
        "Trabajos que agotaron sus reintentos. Solo se ven ids y el último error, nunca el contenido.",
      typeLabel: "Tipo",
      allTypes: "Todos",
      columns: {
        type: "Tipo",
        tenant: "Inmobiliaria",
        attempts: "Intentos",
        error: "Último error",
        failedAt: "Falló",
        actions: "Acciones",
      },
      globalJob: "Global",
      retry: "Reintentar",
      retryTitle: "Reintentar el envío",
      retryText: "El trabajo vuelve a la cola y empieza de cero sus intentos.",
      retryConfirm: "Reintentar",
      retried: "Envío reintentado.",
      emptyTitle: "No hay envíos fallidos",
      emptyText: "Todo lo que se encoló salió bien.",
      errorTitle: "No pudimos cargar los envíos fallidos",
    },
  },
} as const;

/** Texto de una falla de una accion. Se decide por `kind` y `code`; el texto de la API solo si no hay uno propio. */
export function failureText(
  kind: CallFailureKind,
  code: string | undefined,
  apiMessage: string,
): string {
  if (code === "INVALID_TRANSITION") return MESSAGES.failures.invalidTransition;
  switch (kind) {
    case "forbidden":
      return MESSAGES.failures.forbidden;
    case "not_found":
      return MESSAGES.failures.notFound;
    case "rate_limited":
      return MESSAGES.failures.rateLimited;
    case "feature":
      return MESSAGES.failures.feature;
    case "unavailable":
      return MESSAGES.failures.unavailable;
    case "conflict":
    case "validation":
      return apiMessage || MESSAGES.failures.unknown;
    case "unknown":
      return MESSAGES.failures.unknown;
  }
}
