import type {
  ListingLocale,
  ListingStatus,
  PostStatus,
  PostTransitionTarget,
  TranslationStatus,
} from "@smartprop/shared";
import type { CallFailureKind } from "@/lib/api/server/action-call";

/** Textos de interfaz del blog (notas) del panel. El panel todavia no usa una libreria de i18n: son constantes. */

export const POST_STATUS_LABELS: Record<PostStatus, string> = {
  draft: "Borrador",
  published: "Publicada",
  archived: "Archivada",
};

export const TRANSLATION_STATUS_LABELS: Record<TranslationStatus, string> = {
  draft: "Borrador",
  approved: "Aprobada",
};

export const LOCALE_LABELS: Record<ListingLocale, string> = {
  es: "Español",
  en: "English",
  pt: "Português",
};

export const LISTING_STATUS_LABELS: Record<ListingStatus, string> = {
  draft: "Borrador",
  published: "Publicada",
  paused: "Pausada",
  closed: "Cerrada",
};

/** Verbo del boton de cada transicion (por estado de destino). */
export const TRANSITION_LABELS: Record<PostTransitionTarget, string> = {
  published: "Publicar",
  archived: "Archivar",
  draft: "Volver a borrador",
};

export const MESSAGES = {
  list: {
    title: "Blog",
    newButton: "Nueva nota",
    searchLabel: "Buscar por título",
    searchPlaceholder: "Título de la nota",
    statusLabel: "Estado",
    allStatuses: "Todos los estados",
    localeLabel: "Idioma",
    allLocales: "Todos los idiomas",
    filterButton: "Filtrar",
    clearFilters: "Quitar filtros",
    columns: {
      title: "Título",
      status: "Estado",
      locales: "Idiomas",
      updatedAt: "Actualizada",
      views: "Lecturas",
      interactions: "Interacciones",
      shares: "Compartidos",
      author: "Autor",
      publishedAt: "Publicada el",
      createdAt: "Creada el",
    },
    tableCaption: "Notas del blog",
    untitled: "(sin título)",
    emptyTitle: "Todavía no escribiste notas",
    emptyText:
      "Las notas del blog ayudan a que te encuentren en Google y muestran tu conocimiento del mercado.",
    emptyCta: "Escribir la primera",
    noResultsTitle: "No hay notas con esos filtros",
    noResultsText: "Probá con otro título, estado o idioma.",
    errorTitle: "No pudimos cargar tus notas",
    errorText: "Hubo un problema al leer el blog. Probá de nuevo en unos minutos.",
    retry: "Reintentar",
    loading: "Cargando las notas del blog",
    total: (n: number) => (n === 1 ? "1 nota" : `${n} notas`),
    page: (page: number, pages: number) => `Página ${page} de ${pages}`,
    previous: "Anterior",
    next: "Siguiente",
    noMetrics: "—",
  },
  locked: {
    title: "El blog está disponible en otro plan",
    text: "Tu plan actual no incluye el blog. Podés cambiar de plan desde tu suscripción; tus notas no se pierden.",
    cta: "Ver mi suscripción",
  },
  metrics: {
    title: "Métricas del blog",
    period: "Últimos 30 días",
    views: "Lecturas",
    interactions: "Interacciones",
    shares: "Compartidos",
    errorText: "No pudimos cargar las métricas del blog.",
    empty: "Todavía no hay lecturas registradas.",
    more: "Se muestran las notas con más lecturas.",
  },
  editor: {
    newTitle: "Nueva nota",
    editTitle: "Editar nota",
    back: "← Blog",
    saveDraft: "Guardar borrador",
    save: "Guardar cambios",
    saved: "Guardamos los cambios.",
    created: "Creamos la nota como borrador.",
    published: "La nota está publicada. El sitio se actualiza en unos segundos.",
    archived: "Archivamos la nota. Ya no se ve en el sitio.",
    restored: "La nota volvió a borrador.",
    reviewErrors: "Revisá los datos marcados.",
    publishTitle: (n: number) =>
      n === 1 ? "Para publicar falta 1 dato:" : `Para publicar faltan ${n} datos:`,
    languages: "Idiomas de la nota",
    addLanguage: (label: string) => `Agregar ${label}`,
    languageStatus: "Estado de la traducción",
    languageStatusHint:
      "Solo se muestra en el sitio un idioma secundario con la traducción aprobada. El texto lo escribís vos: no hay traducción automática.",
    primaryHint: "Idioma principal: es obligatorio.",
    titleLabel: "Título",
    excerptLabel: "Resumen",
    excerptHint: "Aparece en la lista del blog y al compartir la nota.",
    contentLabel: "Contenido",
    contentHint: "Mínimo 100 caracteres para publicar.",
    coverTitle: "Portada",
    coverAltLabel: "Texto alternativo de la portada",
    coverAltHint: "Describí la imagen para quienes no la ven. Obligatorio para publicar.",
    coverUpload: "Subir portada",
    coverReplace: "Cambiar portada",
    coverRemove: "Quitar portada",
    coverNone: "Sin portada",
    coverHint: "Imagen jpg, png o webp. Se sube a la carpeta de tu inmobiliaria.",
    seoTitle: "Datos para Google",
    metaTitleLabel: "Título SEO",
    metaDescriptionLabel: "Descripción SEO",
    seoHint: "Si los dejás vacíos usamos el título y el resumen.",
    counter: (n: number, max: number) => `${n} de ${max} caracteres`,
    mentionsTitle: "Publicaciones mencionadas",
    mentionsHint:
      "Hasta 10 publicaciones de tu inmobiliaria. Las tarjetas del texto salen de esta lista.",
    mentionsSearch: "Buscar una publicación",
    mentionsSearchHint: "Escribí al menos 2 letras del título.",
    mentionsNone: "Ninguna publicación mencionada.",
    mentionsEmpty: "No encontramos publicaciones con ese texto.",
    mentionsFull: "Llegaste al máximo de 10 publicaciones.",
    mentionRemove: (title: string) => `Quitar ${title}`,
    mentionInsert: (title: string) => `Insertar tarjeta de ${title}`,
    previewTitle: "Vista previa",
    previewHint: "Así se ve el contenido en el sitio (el diseño final lo pone tu plantilla).",
    previewEmpty: "Todavía no hay contenido para mostrar.",
    previewImageMissing: "Imagen no disponible en la vista previa",
    previewCard: "Tarjeta de publicación",
    statusLabel: "Estado de la nota",
    publishedAt: (date: string) => `Publicada el ${date}`,
    notPublished: "Todavía no se publicó",
    confirmArchiveTitle: "¿Archivar esta nota?",
    confirmArchiveText:
      "Deja de verse en el sitio y la dirección se conserva. Podés volver a ponerla en borrador cuando quieras.",
    confirmArchiveYes: "Archivar nota",
    notFoundTitle: "No encontramos esta nota",
    notFoundText: "Puede que no exista o que el enlace no sea correcto.",
    notFoundCta: "Volver al blog",
    editorLoading: "Cargando el editor de texto",
    unsavedWarning: "Tenés cambios sin guardar.",
    contentIssue: "El contenido tiene un problema",
  },
  toolbar: {
    label: "Formato del texto",
    bold: "Negrita",
    italic: "Cursiva",
    heading2: "Título",
    heading3: "Subtítulo",
    paragraph: "Párrafo",
    bulletList: "Lista con viñetas",
    orderedList: "Lista numerada",
    blockquote: "Cita",
    horizontalRule: "Línea divisoria",
    hardBreak: "Salto de línea",
    link: "Enlace",
    unlink: "Quitar enlace",
    image: "Imagen",
    card: "Insertar tarjeta de publicación",
    undo: "Deshacer",
    redo: "Rehacer",
    editorLabel: "Contenido de la nota",
  },
  link: {
    title: "Enlace",
    urlLabel: "Dirección",
    urlHint: "Empieza con http://, https:// o mailto:",
    invalid: "El enlace tiene que empezar con http://, https:// o mailto:",
    apply: "Aplicar",
    cancel: "Cancelar",
  },
  image: {
    title: "Insertar imagen",
    fileLabel: "Imagen",
    altLabel: "Texto alternativo",
    altHint: "Obligatorio: describí la imagen.",
    altRequired: "La imagen necesita texto alternativo",
    fileRequired: "Elegí una imagen",
    insert: "Subir e insertar",
    cancel: "Cancelar",
  },
  upload: {
    signing: "Preparando la subida...",
    uploading: "Subiendo...",
    rejected: "El servicio de imágenes rechazó el archivo. Probá con otro.",
    network: "No pudimos subir el archivo. Revisá tu conexión y probá de nuevo.",
    onlyImages: "Solo se admiten imágenes jpg, png o webp.",
  },
  failures: {
    forbidden: "Tu rol no puede hacer esto. Pedile a un administrador de tu inmobiliaria.",
    invalidTransition: "La nota cambió de estado. Actualizamos la pantalla.",
    notFound: "No encontramos el elemento. Puede que ya no exista.",
    rateLimited: "Hiciste muchos cambios seguidos. Esperá un momento y probá de nuevo.",
    feature: "Tu plan no incluye el blog.",
    unavailable: "No pudimos conectarnos con el servidor. Probá de nuevo en unos minutos.",
    unknown: "Ocurrió un error inesperado. Probá de nuevo.",
    invalid: "Revisá los datos ingresados.",
  },
} as const;

/** Texto de un fallo generico de la API que no tiene un caso propio. */
export function failureText(kind: CallFailureKind, code: string | undefined, apiMessage: string) {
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
