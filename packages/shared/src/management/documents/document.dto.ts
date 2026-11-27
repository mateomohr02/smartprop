import { z } from "zod";
import {
  DocumentKindSchema,
  DocumentMimeTypeSchema,
  DocumentOwnerTypeSchema,
  DocumentStatusSchema,
} from "../../enums/management/document.enums.js";
import { MAX_DOCUMENT_BYTES } from "./document-file.js";

const UtcInstantSchema = z.iso.datetime("La fecha no es válida (UTC)");

/**
 * Documento privado (`Document`) para el panel. Lista blanca: **sin `storageKey`, sin URL base del bucket y sin
 * `tenantId`** (SEC-39: ninguna respuesta incluye una clave de objeto). El archivo se obtiene solo por una URL
 * firmada de 5 minutos (`SignedLinkDto`). `fileName` puede contener datos personales: solo se devuelve acá.
 */
export const DocumentDtoSchema = z.object({
  id: z.uuid(),
  kind: DocumentKindSchema,
  ownerType: DocumentOwnerTypeSchema,
  ownerId: z.uuid(),
  fileName: z.string().min(1),
  mimeType: DocumentMimeTypeSchema,
  sizeBytes: z.number().int().min(0).max(MAX_DOCUMENT_BYTES),
  status: DocumentStatusSchema,
  /** Usuario que lo subió; `null` si lo generó el sistema (PDF de un recibo o de una liquidación). */
  uploadedBy: z.uuid().nullable(),
  createdAt: UtcInstantSchema,
});
export type DocumentDto = z.infer<typeof DocumentDtoSchema>;

/** `GET /documents?ownerType&ownerId`. */
export const DocumentListDtoSchema = z.array(DocumentDtoSchema);
export type DocumentListDto = z.infer<typeof DocumentListDtoSchema>;

/**
 * Enlace de descarga de un archivo: URL firmada que vence en `expiresAt` (5 minutos, SEC-24) y fuerza la
 * descarga (`Content-Disposition: attachment`). Lo usan los documentos, los recibos y las liquidaciones.
 */
export const SignedLinkDtoSchema = z.object({
  url: z.url({ protocol: /^https$/, error: "El enlace no es válido" }),
  expiresAt: UtcInstantSchema,
});
export type SignedLinkDto = z.infer<typeof SignedLinkDtoSchema>;
