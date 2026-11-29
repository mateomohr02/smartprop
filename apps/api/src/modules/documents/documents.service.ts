import { createHash, randomUUID } from "node:crypto";
import {
  checkDocumentFile,
  DOCUMENT_LINK_TTL_SECONDS,
  documentStorageKey,
  DocumentUploadFieldsSchema,
  sanitizeDocumentFileName,
  type DocumentDto,
  type DocumentListQuery,
  type SignedLinkDto,
  type UserRole,
} from "@smartprop/shared";
import type { Sequelize } from "sequelize";
import {
  createDocumentsRepository,
  type DocumentsRepository,
} from "../../db/repositories/management/documents.repository.js";
import type { DocumentStorage } from "../../integrations/document-storage/index.js";
import type { Clock } from "../../shared/clock/index.js";
import { forbidden, notFound, validationError } from "../../shared/http/errors.js";
import {
  requireTenantId,
  runOutsideContext,
  withTenantContext,
} from "../../shared/tenancy/index.js";
import { MANAGEMENT_AUDIT_ACTIONS, writeManagementAudit } from "../management/management.audit.js";
import {
  documentNotAvailable,
  documentTooLarge,
  documentTypeNotAllowed,
  translateStorageError,
} from "./documents.errors.js";
import { toDocumentDto } from "./documents.mapper.js";

export interface DocumentsServiceDeps {
  /** Conexion del rol `app`: la subida abre transacciones propias (ver `upload`). */
  sequelize: Sequelize;
  storage: DocumentStorage;
  clock: Clock;
  repository?: DocumentsRepository;
}

/** Nombre generico del archivo en la URL firmada (H5): el nombre original puede ser un dato personal y no viaja en la URL. */
const EXTENSION_BY_MIME: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
};

export function genericDownloadName(documentId: string, mimeType: string): string {
  return `documento-${documentId}.${EXTENSION_BY_MIME[mimeType] ?? "bin"}`;
}

/** Quien pide: el `agent` solo ve y sube documentos de un contrato que no son de identidad (arquitectura «Documentos»). */
export interface DocumentsActor {
  userId: string;
  role: UserRole;
}

export interface DocumentsService {
  /**
   * Sube un documento (L14-09..11). `fields` es lo que llego en el `multipart` (sin validar). Orden: campos -> tamano y tipo por
   * los primeros bytes (nada se guarda si fallan) -> el dueño existe en el tenant (404) -> fila `pending` -> objeto en el almacen
   * -> `available`. Si el almacen falla, la fila queda `pending` y el barrido la descarta; nunca queda un objeto sin fila.
   */
  upload(
    actor: DocumentsActor,
    fields: unknown,
    file: { buffer: Buffer; originalName: string },
  ): Promise<DocumentDto>;
  list(actor: DocumentsActor, query: DocumentListQuery): Promise<DocumentDto[]>;
  /** URL firmada de 5 minutos que fuerza la descarga, con su `AuditLog` (solo IDs). */
  link(actor: DocumentsActor, documentId: string): Promise<SignedLinkDto>;
  /** Borrado logico; el objeto se borra a los 7 dias (barrido). Idempotente sobre un documento ya borrado. */
  remove(actor: DocumentsActor, documentId: string): Promise<void>;
}

/**
 * Regla del agente (arquitectura «Documentos» y «Permisos por rol»): solo documentos de un CONTRATO. Subir: unicamente
 * `kind = contract`; ver y pedir el enlace: cualquiera que no sea `identity`. Owner y admin no tienen restriccion.
 */
const isAgent = (actor: DocumentsActor): boolean => actor.role === "agent";

/** Documentos que la API genera (no se suben ni se borran por la API de documentos; O-68). */
const SYSTEM_GENERATED_KINDS: ReadonlySet<string> = new Set(["receipt", "settlement"]);

export function createDocumentsService(deps: DocumentsServiceDeps): DocumentsService {
  const { sequelize, storage, clock } = deps;
  const repository = deps.repository ?? createDocumentsRepository();
  return {
    async upload(actor, fields, file) {
      const userId = actor.userId;
      const parsed = DocumentUploadFieldsSchema.safeParse({ ...(fields as object) });
      if (!parsed.success) {
        throw validationError(
          parsed.error.issues.map((issue) => ({
            field: issue.path.join("."),
            message: issue.message,
          })),
        );
      }
      const { kind, ownerType, ownerId } = parsed.data;
      // Los recibos los genera la API al cobrar (GM4): no se suben. El enum los admite (lo comparte la lectura), pero aca se rechaza.
      const receiptIssues = [
        ...(String(ownerType) === "receipt"
          ? [{ field: "ownerType", message: "Los recibos los genera el sistema" }]
          : []),
        ...(String(kind) === "receipt"
          ? [{ field: "kind", message: "Los recibos los genera el sistema" }]
          : []),
      ];
      if (receiptIssues.length > 0) throw validationError(receiptIssues);
      if (isAgent(actor) && (ownerType !== "lease_contract" || kind !== "contract"))
        throw forbidden();
      const checked = checkDocumentFile(file.buffer);
      if (!checked.ok) {
        throw checked.code === "DOCUMENT_TOO_LARGE" ? documentTooLarge() : documentTypeNotAllowed();
      }
      // Bajo RLS y con el `tenantId` del contexto: un dueño de otro tenant (o inexistente) es 404.
      if (!(await repository.ownerExists(ownerType, ownerId))) throw notFound();

      const tenantId = requireTenantId();
      const id = randomUUID();
      const storageKey = documentStorageKey(tenantId, id);
      const row = {
        id,
        storageKey,
        kind,
        ownerType,
        ownerId,
        fileName: sanitizeDocumentFileName(file.originalName),
        mimeType: checked.mimeType,
        sizeBytes: file.buffer.length,
        sha256: createHash("sha256").update(file.buffer).digest("hex"),
        uploadedBy: userId,
        createdAt: clock.now(),
      };

      // El cupo de subidas simultaneas ya se tomo ANTES de leer el cuerpo (middleware de la ruta, N1).
      // La transaccion del request se revierte ante cualquier 4xx/5xx: para que la fila `pending` sobreviva a una caida del
      // almacen (y el barrido la limpie) se confirma en una transaccion INDEPENDIENTE, antes de subir el objeto. Asi tampoco
      // puede quedar un objeto sin fila. Es el mismo recurso que usa el backoffice para auditar un 2FA rechazado.
      await runOutsideContext(() =>
        withTenantContext(sequelize, tenantId, () => repository.insertPending(row)),
      );
      try {
        await storage.put(tenantId, {
          key: storageKey,
          body: file.buffer,
          contentType: checked.mimeType,
        });
      } catch (error) {
        throw translateStorageError(error);
      }
      // N2: el dueño pudo borrarse (borrador) entre la verificacion inicial y ahora. Se recomprueba en la MISMA transaccion
      // que confirma el documento; si ya no existe, el documento queda `deleted` y el objeto se borra.
      const outcome = await runOutsideContext(() =>
        withTenantContext(sequelize, tenantId, async () => {
          if (!(await repository.ownerExists(ownerType, ownerId, { lockShared: true }))) {
            await repository.markDeleted(id, clock.now());
            return { orphaned: true as const };
          }
          return { orphaned: false as const, row: await repository.markAvailable(id) };
        }),
      );
      if (outcome.orphaned) {
        try {
          await storage.delete(tenantId, storageKey);
        } catch {
          // El documento quedo `deleted`: lo purga el barrido.
        }
        throw notFound();
      }
      // Solo si el barrido la descarto mientras se subia (mas de una hora en `pending`): el objeto queda para la purga.
      if (!outcome.row) throw documentNotAvailable();
      return toDocumentDto(outcome.row);
    },

    async list(actor, query) {
      if (isAgent(actor) && query.ownerType !== "lease_contract") throw forbidden();
      if (!(await repository.ownerExists(query.ownerType, query.ownerId))) throw notFound();
      const rows = await repository.listAvailable(query.ownerType, query.ownerId);
      return rows.filter((row) => !isAgent(actor) || row.kind !== "identity").map(toDocumentDto);
    },

    async link(actor, documentId) {
      const userId = actor.userId;
      const document = await repository.findById(documentId);
      if (!document) throw notFound();
      if (
        isAgent(actor) &&
        (document.ownerType !== "lease_contract" || document.kind === "identity")
      ) {
        throw forbidden();
      }
      if (document.status !== "available") throw documentNotAvailable();
      const expiresAt = new Date(clock.now().getTime() + DOCUMENT_LINK_TTL_SECONDS * 1000);
      let url: string;
      try {
        url = await storage.signedDownloadUrl(requireTenantId(), document.storageKey, expiresAt, {
          fileName: genericDownloadName(document.id, document.mimeType),
          contentType: document.mimeType,
        });
      } catch (error) {
        throw translateStorageError(error);
      }
      // Solo IDs: ni el nombre del archivo ni la clave del objeto ni la URL.
      await writeManagementAudit({
        action: MANAGEMENT_AUDIT_ACTIONS.documentLinkIssued,
        userId,
        entity: "Document",
        entityId: document.id,
      });
      return { url, expiresAt: expiresAt.toISOString() };
    },

    async remove(actor, documentId) {
      const userId = actor.userId;
      const document = await repository.findById(documentId);
      if (!document) throw notFound();
      // O-68: los PDF que genera el sistema (recibos y liquidaciones) no se borran a mano, como tampoco se suben: 422 sin escrituras.
      if (SYSTEM_GENERATED_KINDS.has(String(document.kind))) {
        throw validationError([
          { field: "kind", message: "Los recibos y las liquidaciones los genera el sistema" },
        ]);
      }
      if (document.status === "deleted") return;
      if (document.status === "pending") throw documentNotAvailable();
      if (!(await repository.markDeleted(document.id, clock.now()))) return;
      // Solo IDs: ni el nombre del archivo ni la clave del objeto.
      await writeManagementAudit({
        action: MANAGEMENT_AUDIT_ACTIONS.documentDeleted,
        userId,
        entity: "Document",
        entityId: document.id,
      });
    },
  };
}
