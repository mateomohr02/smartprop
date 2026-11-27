import type { DocumentDto } from "@smartprop/shared";
import type { DocumentRow } from "../../db/repositories/management/documents.repository.js";

/** Lista blanca del contrato: sin `storageKey`, `sha256` ni `tenantId` (SEC-39). */
export function toDocumentDto(row: DocumentRow): DocumentDto {
  return {
    id: row.id,
    kind: row.kind,
    ownerType: row.ownerType,
    ownerId: row.ownerId,
    fileName: row.fileName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    status: row.status,
    uploadedBy: row.uploadedBy,
    createdAt: row.createdAt.toISOString(),
  };
}
