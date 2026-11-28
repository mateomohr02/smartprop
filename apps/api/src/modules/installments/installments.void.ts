import type { InstallmentDetailWithCollectionDto, InstallmentVoid } from "@smartprop/shared";
import type { InstallmentsCollectionRepository } from "../../db/repositories/management/installments-collection.repository.js";
import type { InstallmentsRepository } from "../../db/repositories/management/installments.repository.js";
import type { Clock } from "../../shared/clock/index.js";
import { notFound } from "../../shared/http/errors.js";
import type { TenancyContext } from "../../shared/tenancy/index.js";
import { alreadyReversed } from "../ledger/ledger.errors.js";
import type { LedgerService } from "../ledger/ledger.service.js";
import { MANAGEMENT_AUDIT_ACTIONS } from "../management/management.audit.js";
import { writeInstallmentAudit } from "./installments.audit.js";
import type { InstallmentDebtService } from "./installments.debt.js";
import { installmentHasPayments, invalidInstallmentTransition } from "./installments.errors.js";
import type { InstallmentActor, InstallmentsService } from "./installments.service.js";

/**
 * Anular una cuota (D47, GM4-06; L22-09 y L22-10). `POST /installments/:id/void` con el motivo codificado de toda reversa:
 *  - borrador -> `void` sin asiento (lo hace `InstallmentsService.voidDraft`, GM3);
 *  - emitida SIN cobros vigentes -> reversa exacta del asiento A (`reverseTransaction`, idempotente), `issued -> void`,
 *    `voidTransactionId` y `AuditLog`, todo en la transaccion del request (L22-09);
 *  - `partial` o `paid`, o con cobros vigentes imputados -> 409 `INSTALLMENT_HAS_PAYMENTS` (L22-10): primero se revierten los cobros;
 *  - ya anulada -> 409 `ALREADY_REVERSED` si estaba emitida (un borrador descartado repite 409 `INVALID_TRANSITION`, como en GM3).
 *
 * ORDEN DE BLOQUEOS (O-40), el mismo que el de cobros y reversas: contrato -> cuota -> moneda del libro (dentro de `LedgerService`).
 * La cuota se lee antes, sin bloquear, solo para saber de que contrato es. Anular y cobrar a la vez se serializan por el contrato:
 * el que llega segundo ve el estado que dejo el primero (una cuota ya `void` no se cobra; una cuota con cobro no se anula).
 */

export interface InstallmentVoidServiceDeps {
  installments: InstallmentsRepository;
  collection: InstallmentsCollectionRepository;
  /** Descarta borradores (GM3). */
  drafts: Pick<InstallmentsService, "voidDraft">;
  ledger: Pick<LedgerService, "reverseTransaction">;
  /** Arma la respuesta (`InstallmentDetailWithCollectionDto`). */
  details: Pick<InstallmentDebtService, "installmentDetail">;
  clock: Clock;
}

export interface InstallmentVoidService {
  voidInstallment(
    ctx: TenancyContext,
    actor: InstallmentActor,
    id: string,
    input: InstallmentVoid,
  ): Promise<InstallmentDetailWithCollectionDto>;
}

export function createInstallmentVoidService(
  deps: InstallmentVoidServiceDeps,
): InstallmentVoidService {
  const { installments, collection, drafts, ledger, details, clock } = deps;

  return {
    async voidInstallment(ctx, actor, id, input) {
      const found = await installments.findInstallment(ctx, id);
      if (!found) throw notFound();
      await installments.lockContractForGeneration(ctx, found.contractId);
      const row = await installments.findInstallment(ctx, id, { lock: true });
      if (!row) throw notFound();

      switch (row.status) {
        case "draft":
          await drafts.voidDraft(ctx, actor, id, input);
          return details.installmentDetail(ctx, actor, id);
        case "void":
          if (row.issuedAt !== null) throw alreadyReversed();
          throw invalidInstallmentTransition("not_draft");
        case "partial":
        case "paid":
          throw installmentHasPayments();
        case "issued":
          break;
      }

      // Con la cuota bloqueada, un cobro vigente solo se ve por sus imputaciones (L22-10).
      if (row.paidAmount !== 0 || (await collection.countPostedAllocations(ctx, id)) > 0) {
        throw installmentHasPayments();
      }
      const issueTransactionId = await collection.findIssueTransactionId(ctx, id);
      if (issueTransactionId === null) {
        throw new Error("Una cuota emitida debe tener su asiento de emision");
      }

      // Asiento de reversa ANTES de pasar la cuota a `void` (la base exige `voidTransactionId` en una cuota emitida anulada).
      const reversal = await ledger.reverseTransaction(
        ctx,
        {
          transactionId: issueTransactionId,
          reasonCode: input.reasonCode,
          createdBy: actor.userId,
        },
        { actorRole: actor.role },
      );
      const voided = await collection.markIssuedVoid(ctx, id, {
        voidTransactionId: reversal.transactionId,
        at: clock.now(),
      });
      if (!voided) throw installmentHasPayments();

      await writeInstallmentAudit({
        action: MANAGEMENT_AUDIT_ACTIONS.installmentVoided,
        userId: actor.userId,
        entity: "Installment",
        entityId: id,
        before: { status: "issued", totalAmount: row.totalAmount },
        after: {
          contractId: row.contractId,
          periodMonth: row.periodMonth,
          reasonCode: input.reasonCode,
          wasDraft: false,
          transactionId: issueTransactionId,
          reversalTransactionId: reversal.transactionId,
        },
      });
      return details.installmentDetail(ctx, actor, id);
    },
  };
}
