/** Textos de los documentos del contrato (G5). Los errores de la API salen de `leases/messages` (`failureText`). */
export const DOCUMENT_MESSAGES = {
  title: "Documentos del contrato",
  intro:
    "PDF, JPEG o PNG de hasta 10 MB. Solo los ve tu equipo; se descargan con un enlace que dura 5 minutos.",
  introAgent:
    "Podés subir y descargar el contrato y sus anexos (PDF, JPEG o PNG de hasta 10 MB). Eliminar un documento lo hace el dueño o un administrador.",
  chooseFile: "Elegir archivo",
  takePhoto: "Sacar foto",
  empty:
    "Todavía no hay documentos. Subí el contrato firmado, el DNI de las partes o lo que necesites guardar.",
  loading: "Cargando documentos…",
  loadErrorTitle: "No pudimos cargar los documentos",
  loadErrorText: "Probá de nuevo en unos minutos.",
  retry: "Reintentar",
  uploading: (name: string) => `Subiendo ${name}…`,
  uploaded: (name: string) => `Subimos ${name}.`,
  download: "Descargar",
  downloadFor: (name: string) => `Descargar ${name}`,
  downloading: "Preparando…",
  remove: "Eliminar",
  removeFor: (name: string) => `Eliminar ${name}`,
  removeTitle: "¿Eliminar el documento?",
  removeText: (name: string) => `Se elimina “${name}”. Se borra definitivamente a los 7 días.`,
  removeConfirm: "Eliminar",
  removed: "Eliminamos el documento.",
  tooLarge: "El archivo pesa más de 10 MB. Probá con uno más liviano.",
  badType: "El archivo tiene que ser un PDF, una foto JPEG o una imagen PNG.",
} as const;
