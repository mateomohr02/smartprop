import { z } from "zod";
import {
  DocumentKindSchema,
  DocumentOwnerTypeSchema,
} from "../../enums/management/document.enums.js";

/**
 * Campos de texto de la subida `POST /documents` (`multipart/form-data`: `file` + estos tres). El archivo no pasa
 * por Zod: la API lo lee en memoria con tope de `MAX_DOCUMENT_BYTES` y lo verifica con `checkDocumentFile`.
 * Ningún campo es la clave del objeto: la arma la API (SEC-25).
 *
 * Un agente solo sube `kind = contract` de un contrato y no ve `identity` (arquitectura «Permisos por rol»): lo
 * decide la API por rol; el contrato no cruza `kind` con `ownerType`.
 */
export const DocumentUploadFieldsSchema = z.object({
  kind: DocumentKindSchema,
  ownerType: DocumentOwnerTypeSchema,
  ownerId: z.uuid("El objeto del documento no es válido"),
});
export type DocumentUploadFields = z.infer<typeof DocumentUploadFieldsSchema>;

/** `GET /documents?ownerType&ownerId`: los documentos de un objeto (ambos obligatorios). */
export const DocumentListQuerySchema = z.object({
  ownerType: DocumentOwnerTypeSchema,
  ownerId: z.uuid("El objeto del documento no es válido"),
});
export type DocumentListQuery = z.infer<typeof DocumentListQuerySchema>;

export const DocumentIdParamSchema = z.object({ id: z.uuid("El documento no es válido") });
