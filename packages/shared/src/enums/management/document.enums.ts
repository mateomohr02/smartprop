import { z } from "zod";

/** Clase de documento (`Document.kind`): contrato, identidad (DNI, CUIT...), recibo, liquidación, factura u otro. */
export const DOCUMENT_KINDS = [
  "contract",
  "identity",
  "receipt",
  "settlement",
  "invoice",
  "other",
] as const;
export const DocumentKindSchema = z.enum(DOCUMENT_KINDS, "La clase de documento no es válida");
export type DocumentKind = z.infer<typeof DocumentKindSchema>;

/**
 * A qué objeto pertenece un documento (`Document.ownerType`). Es **polimórfico**: no hay FK; el servicio verifica,
 * bajo RLS, que el objeto es del tenant antes de insertar (404 si no, SEC-25).
 */
export const DOCUMENT_OWNER_TYPES = [
  "lease_contract",
  "person",
  "property",
  "expense",
  "owner_settlement",
  "receipt",
] as const;
export const DocumentOwnerTypeSchema = z.enum(
  DOCUMENT_OWNER_TYPES,
  "El objeto del documento no es válido",
);
export type DocumentOwnerType = z.infer<typeof DocumentOwnerTypeSchema>;

/** Estado de un documento: `pending` (subida en curso) → `available` → `deleted` (borrado lógico). */
export const DOCUMENT_STATUSES = ["pending", "available", "deleted"] as const;
export const DocumentStatusSchema = z.enum(
  DOCUMENT_STATUSES,
  "El estado del documento no es válido",
);
export type DocumentStatus = z.infer<typeof DocumentStatusSchema>;

/** Tipos de archivo admitidos (O-13: sin antivirus; solo estos tres, verificados por sus primeros bytes). */
export const DOCUMENT_MIME_TYPES = ["application/pdf", "image/jpeg", "image/png"] as const;
export const DocumentMimeTypeSchema = z.enum(
  DOCUMENT_MIME_TYPES,
  "El tipo de archivo no está permitido (solo PDF, JPEG o PNG)",
);
export type DocumentMimeType = z.infer<typeof DocumentMimeTypeSchema>;
