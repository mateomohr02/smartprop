import type { DocumentKind, DocumentMimeType, DocumentOwnerType } from "@smartprop/shared";
import { Op } from "sequelize";
import { DocumentModel } from "../../models/document.model.js";
import { LeaseContractModel } from "../../models/lease-contract.model.js";
import { PersonModel } from "../../models/person.model.js";
import { PropertyModel } from "../../models/property.model.js";
import { requireContext, requireTenantId } from "../../../shared/tenancy/index.js";

/** Fila de `Document` sin la clave del objeto (`storageKey` nunca sale de la capa de datos hacia las respuestas). */
export interface DocumentRow {
  id: string;
  kind: DocumentKind;
  ownerType: DocumentOwnerType;
  ownerId: string;
  fileName: string;
  mimeType: DocumentMimeType;
  sizeBytes: number;
  status: "pending" | "available" | "deleted";
  uploadedBy: string;
  createdAt: Date;
}

/** Lo que el barrido necesita para borrar el objeto: el id y la clave (nunca sale de la API ni de un log). */
export interface PurgeCandidate {
  id: string;
  storageKey: string;
}

export interface InsertPendingInput {
  id: string;
  storageKey: string;
  kind: DocumentKind;
  ownerType: DocumentOwnerType;
  ownerId: string;
  fileName: string;
  mimeType: DocumentMimeType;
  sizeBytes: number;
  sha256: string;
  uploadedBy: string;
  /** Instante del `Clock` inyectado: el barrido mide la antiguedad del `pending` con el mismo reloj. */
  createdAt: Date;
}

/**
 * Acceso a `Document` (D47, I13). Todo corre en la transaccion del contexto; el `tenantId` sale SOLO del contexto y va en cada
 * `where` (guard del ORM). La tabla no tiene `DELETE`: el borrado es logico (`status = 'deleted'`).
 */
export interface DocumentsRepository {
  /**
   * `true` si el objeto `(ownerType, ownerId)` existe en el tenant del contexto. El dueño es polimorfico (sin FK): el servicio
   * lo verifica bajo RLS antes de insertar. Los tipos cuyo modulo todavia no existe (`expense`, `owner_settlement`, `receipt`)
   * responden `false`: cuando su hito agregue la tabla, suma aca su verificacion. Con `lockShared` toma `FOR SHARE` sobre la fila del
   * dueño: un borrado concurrente (borrador) espera a que esta transaccion termine, asi que quien confirma el documento no ve un
   * dueño que desaparece justo despues (N2).
   */
  ownerExists(
    ownerType: DocumentOwnerType,
    ownerId: string,
    options?: { lockShared?: boolean },
  ): Promise<boolean>;
  insertPending(input: InsertPendingInput): Promise<void>;
  /** `pending -> available`. Devuelve la fila, o `null` si ya no estaba `pending` (el barrido la descarto). */
  markAvailable(id: string): Promise<DocumentRow | null>;
  /** Documentos `available` del objeto, del mas nuevo al mas viejo. */
  listAvailable(ownerType: DocumentOwnerType, ownerId: string): Promise<DocumentRow[]>;
  findById(id: string): Promise<(DocumentRow & { storageKey: string }) | null>;
  /** Borrado logico: `pending|available -> deleted`. `false` si ya estaba borrado. */
  markDeleted(id: string, at: Date): Promise<boolean>;
  /** Barrido: `pending` creados antes de `createdBefore` pasan a `deleted`. Devuelve cuantos. */
  discardStalePending(createdBefore: Date, at: Date): Promise<number>;
  /** Barrido: documentos `deleted` con `deletedAt <= deletedBefore` cuyo objeto todavia no se borro. */
  purgeCandidates(deletedBefore: Date, limit: number): Promise<PurgeCandidate[]>;
  /** Barrido: marca `purgedAt` (solo pasa de nulo a un valor). Devuelve cuantos marco. */
  markPurged(ids: readonly string[], at: Date): Promise<number>;
}

function toRow(model: DocumentModel): DocumentRow {
  return {
    id: model.id,
    kind: model.kind,
    ownerType: model.ownerType,
    ownerId: model.ownerId,
    fileName: model.fileName,
    mimeType: model.mimeType,
    sizeBytes: model.sizeBytes,
    status: model.status,
    uploadedBy: model.uploadedBy,
    createdAt: model.createdAt,
  };
}

export function createDocumentsRepository(): DocumentsRepository {
  const tx = () => requireContext().transaction;

  return {
    async ownerExists(ownerType, ownerId, lockOptions) {
      const tenantId = requireTenantId();
      const where = { id: ownerId, tenantId };
      const transaction = tx();
      const options = {
        where,
        attributes: ["id"],
        transaction,
        ...(lockOptions?.lockShared ? { lock: transaction.LOCK.SHARE } : {}),
      };
      switch (ownerType) {
        case "lease_contract":
          return (await LeaseContractModel.findOne(options)) !== null;
        case "person":
          return (await PersonModel.findOne(options)) !== null;
        case "property":
          return (await PropertyModel.findOne(options)) !== null;
        default:
          return false;
      }
    },

    async insertPending(input) {
      await DocumentModel.create(
        {
          id: input.id,
          tenantId: requireTenantId(),
          kind: input.kind,
          ownerType: input.ownerType,
          ownerId: input.ownerId,
          fileName: input.fileName,
          mimeType: input.mimeType,
          sizeBytes: input.sizeBytes,
          storageKey: input.storageKey,
          sha256: input.sha256,
          status: "pending",
          uploadedBy: input.uploadedBy,
          createdAt: input.createdAt,
        },
        { transaction: tx(), returning: false },
      );
    },

    async markAvailable(id) {
      const tenantId = requireTenantId();
      const [count] = await DocumentModel.update(
        { status: "available" },
        { where: { id, tenantId, status: "pending" }, transaction: tx() },
      );
      if (count === 0) return null;
      const row = await DocumentModel.findOne({ where: { id, tenantId }, transaction: tx() });
      return row ? toRow(row) : null;
    },

    async listAvailable(ownerType, ownerId) {
      const rows = await DocumentModel.findAll({
        where: { tenantId: requireTenantId(), ownerType, ownerId, status: "available" },
        order: [
          ["createdAt", "DESC"],
          ["id", "ASC"],
        ],
        transaction: tx(),
      });
      return rows.map(toRow);
    },

    async findById(id) {
      const row = await DocumentModel.findOne({
        where: { id, tenantId: requireTenantId() },
        transaction: tx(),
      });
      return row ? { ...toRow(row), storageKey: row.storageKey } : null;
    },

    async markDeleted(id, at) {
      const [count] = await DocumentModel.update(
        { status: "deleted", deletedAt: at },
        {
          where: { id, tenantId: requireTenantId(), status: { [Op.in]: ["pending", "available"] } },
          transaction: tx(),
        },
      );
      return count > 0;
    },

    async discardStalePending(createdBefore, at) {
      const [count] = await DocumentModel.update(
        { status: "deleted", deletedAt: at },
        {
          where: {
            tenantId: requireTenantId(),
            status: "pending",
            createdAt: { [Op.lt]: createdBefore },
          },
          transaction: tx(),
        },
      );
      return count;
    },

    async purgeCandidates(deletedBefore, limit) {
      const rows = await DocumentModel.findAll({
        where: {
          tenantId: requireTenantId(),
          status: "deleted",
          purgedAt: null,
          deletedAt: { [Op.lte]: deletedBefore },
        },
        attributes: ["id", "tenantId", "storageKey"],
        order: [["deletedAt", "ASC"]],
        limit,
        transaction: tx(),
      });
      return rows.map((row) => ({ id: row.id, storageKey: row.storageKey }));
    },

    async markPurged(ids, at) {
      if (ids.length === 0) return 0;
      const [count] = await DocumentModel.update(
        { purgedAt: at },
        {
          where: {
            tenantId: requireTenantId(),
            id: { [Op.in]: [...ids] },
            status: "deleted",
            purgedAt: null,
          },
          transaction: tx(),
        },
      );
      return count;
    },
  };
}
