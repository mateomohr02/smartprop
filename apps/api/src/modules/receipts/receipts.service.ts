import { createHash, randomUUID } from "node:crypto";
import {
  DOCUMENT_LINK_TTL_SECONDS,
  documentStorageKey,
  type ReceiptDto,
  type SignedLinkDto,
  type UserRole,
} from "@smartprop/shared";
import type { Sequelize } from "sequelize";
import {
  createDocumentsRepository,
  type DocumentsRepository,
} from "../../db/repositories/management/documents.repository.js";
import type {
  ReceiptDocumentRow,
  ReceiptRow,
  ReceiptsRepository,
} from "../../db/repositories/management/receipts.repository.js";
import type { DocumentStorage } from "../../integrations/document-storage/index.js";
import { localDay, type Clock } from "../../shared/clock/index.js";
import { forbidden, notFound } from "../../shared/http/errors.js";
import { renderReceipt } from "../../shared/pdf/index.js";
import {
  runOutsideContext,
  withTenantContext,
  type TenancyContext,
} from "../../shared/tenancy/index.js";
import { documentNotAvailable, translateStorageError } from "../documents/documents.errors.js";
import { MANAGEMENT_AUDIT_ACTIONS, writeManagementAudit } from "../management/management.audit.js";
import { receiptPdfFileName, toReceiptDto } from "./receipts.mapper.js";

export interface ReceiptsServiceDeps {
  /** Conexion del rol `app`: el `Document` `pending` se confirma en una transaccion propia (ver `link`). */
  sequelize: Sequelize;
  repository: ReceiptsRepository;
  storage: DocumentStorage;
  clock: Clock;
  documents?: DocumentsRepository;
}

/** Quien pide: sale de la sesion (nunca del body). */
export interface ReceiptsActor {
  userId: string;
  role: UserRole;
}

export interface ReceiptsService {
  /** `GET /payments/:id/receipt`. 404 si el cobro no existe en el tenant. */
  getByPayment(ctx: TenancyContext, actor: ReceiptsActor, paymentId: string): Promise<ReceiptDto>;
  /**
   * `GET /receipts/:id/pdf`: URL firmada de 5 minutos. La primera vez renderiza el PDF y lo guarda en R2 como `Document`
   * (`kind = receipt`); si el recibo se anulo, el PDF lleva «ANULADO» (ver el comentario de `link`).
   */
  link(ctx: TenancyContext, actor: ReceiptsActor, receiptId: string): Promise<SignedLinkDto>;
}

export function createReceiptsService(deps: ReceiptsServiceDeps): ReceiptsService {
  const { sequelize, repository, storage, clock } = deps;
  const documents = deps.documents ?? createDocumentsRepository();

  /** L17-01: el `agent` solo ve recibos si el dueño activo `agentsCanCollect` (igual que los cobros). */
  async function assertCanRead(ctx: TenancyContext, actor: ReceiptsActor): Promise<void> {
    if (actor.role !== "agent") return;
    if (!(await repository.agentsCanCollect(ctx))) throw forbidden();
  }

  /**
   * Renderiza y guarda el PDF del recibo. Mismo orden que la subida de `documents` (nunca un objeto sin fila): fila `pending` en una
   * transaccion INDEPENDIENTE (sobrevive a un rollback del request y la limpia el barrido si el almacen cae) -> objeto -> `available`
   * en la transaccion del request, junto con `Receipt.documentId`.
   */
  async function generate(
    ctx: TenancyContext,
    actor: ReceiptsActor,
    receipt: ReceiptRow,
    voided: boolean,
    fileName: string,
  ): Promise<ReceiptDocumentRow> {
    const tenant = await repository.findTenant(ctx);
    if (!tenant) throw notFound();
    const allocations = await repository.listAllocations(ctx, receipt.paymentId);
    // El instante del documento sale de los datos (alta del recibo o anulacion), no del reloj: mismo dato, mismo PDF.
    const documentAt = voided && receipt.voidedAt ? receipt.voidedAt : receipt.createdAt;
    const pdf = await renderReceipt({
      agencyName: tenant.agencyName,
      agencyCuit: tenant.agencyCuit,
      pointOfSale: receipt.pointOfSale,
      number: receipt.number,
      issuedOn: receipt.issuedOn,
      documentCreatedAt: documentAt.toISOString(),
      voided,
      voidedOn: voided && receipt.voidedAt ? localDay(receipt.voidedAt, tenant.timezone) : null,
      contractNumber: receipt.contractNumber,
      propertyAddress: receipt.propertyAddress,
      lesseeName: receipt.lesseeName,
      currency: receipt.currency,
      amount: receipt.amount,
      principalAmount: receipt.principalAmount,
      lateFeeAmount: receipt.lateFeeAmount,
      receivedOn: receipt.receivedOn,
      method: receipt.method,
      reference: receipt.reference,
      allocations,
    });

    const tenantId = ctx.tenantId;
    if (!tenantId) throw notFound();
    const id = randomUUID();
    const storageKey = documentStorageKey(tenantId, id);
    const mimeType = "application/pdf" as const;
    await runOutsideContext(() =>
      withTenantContext(sequelize, tenantId, () =>
        documents.insertPending({
          id,
          storageKey,
          kind: "receipt",
          ownerType: "receipt",
          ownerId: receipt.id,
          fileName,
          mimeType,
          sizeBytes: pdf.length,
          sha256: createHash("sha256").update(pdf).digest("hex"),
          uploadedBy: actor.userId,
          createdAt: clock.now(),
        }),
      ),
    );
    try {
      await storage.put(tenantId, { key: storageKey, body: pdf, contentType: mimeType });
    } catch (error) {
      throw translateStorageError(error);
    }
    if (!(await documents.markAvailable(id))) throw documentNotAvailable();
    // El primer documento del recibo queda como `documentId` (una sola vez: lo impone la migracion 066). La version anulada de un
    // recibo que ya tenia su PDF vigente NO cambia el puntero: se distingue por el nombre (ver `link`).
    await repository.setDocumentIfEmpty(ctx, receipt.id, id);
    return { id, storageKey, mimeType };
  }

  return {
    async getByPayment(ctx, actor, paymentId) {
      await assertCanRead(ctx, actor);
      const receipt = await repository.findByPaymentId(ctx, paymentId);
      if (!receipt) throw notFound();
      return toReceiptDto(receipt, await repository.listAllocations(ctx, receipt.paymentId));
    },

    /**
     * Anulacion (L17-24, L22): `Receipt.documentId` solo cambia una vez, asi que NO se reemplaza el PDF vigente. El PDF anulado es
     * OTRO `Document` del mismo recibo (`ownerType = receipt`) con el nombre `recibo-PPPP-NNNNNNNN-anulado.pdf`; el pedido de un
     * recibo anulado devuelve siempre ese. Un recibo anulado sin PDF previo genera directamente el anulado (y `documentId` apunta a el).
     * El PDF vigente de un recibo anulado sigue en R2 (es un comprobante que se emitio) pero ya no se entrega.
     *
     * Concurrencia: el recibo se lee `FOR UPDATE`; dos pedidos simultaneos se serializan y el segundo encuentra el documento del primero
     * (un solo `Document`).
     */
    async link(ctx, actor, receiptId) {
      await assertCanRead(ctx, actor);
      const receipt = await repository.findById(ctx, receiptId, { lock: true });
      if (!receipt) throw notFound();
      const voided = receipt.voidedAt !== null;
      const fileName = receiptPdfFileName(receipt, voided);
      const existing = await repository.findAvailableDocument(ctx, receipt.id, fileName);
      const document = existing ?? (await generate(ctx, actor, receipt, voided, fileName));

      const expiresAt = new Date(clock.now().getTime() + DOCUMENT_LINK_TTL_SECONDS * 1000);
      let url: string;
      try {
        url = await storage.signedDownloadUrl(ctx.tenantId ?? "", document.storageKey, expiresAt, {
          fileName,
          contentType: document.mimeType,
        });
      } catch (error) {
        throw translateStorageError(error);
      }
      // Solo IDs y banderas: ni el nombre del inquilino ni la direccion, ni la clave del objeto ni la URL.
      await writeManagementAudit({
        action: MANAGEMENT_AUDIT_ACTIONS.receiptPdfLinkIssued,
        userId: actor.userId,
        entity: "Receipt",
        entityId: receipt.id,
        after: { documentId: document.id, voided, generated: existing === null },
      });
      return { url, expiresAt: expiresAt.toISOString() };
    },
  };
}
