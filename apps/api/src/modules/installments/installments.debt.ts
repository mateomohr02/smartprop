import {
  bigIntToAmount,
  computeContractDebt,
  computeInstallmentDebt,
  formatReceiptNumber,
  type AllocatableInstallment,
  type ContractDebtDto,
  type ContractDebtQuery,
  type InstallmentAllocationDto,
  type InstallmentDebt,
  type InstallmentDetailWithCollectionDto,
  type ReceiptRefDto,
  type UserRole,
} from "@smartprop/shared";
import type {
  DebtLineRow,
  InstallmentAllocationRow,
  InstallmentsCollectionRepository,
  OpenInstallmentReadRow,
} from "../../db/repositories/management/installments-collection.repository.js";
import type { ManagementSettingsRepository } from "../../db/repositories/management/management-settings.repository.js";
import type { InstallmentsRepository } from "../../db/repositories/management/installments.repository.js";
import { localDay, type Clock } from "../../shared/clock/index.js";
import { forbidden, notFound, validationError } from "../../shared/http/errors.js";
import type { TenancyContext } from "../../shared/tenancy/index.js";
import { toInstallmentDetailDto } from "./installments.mapper.js";

/**
 * Deuda del contrato y cobranza de la cuota (D47, GM4-06; L17 y arquitectura «Cuotas»):
 *  - `GET /contracts/:id/debt?asOf` -> `ContractDebtDto`: las cuotas `issued` y `partial` con su saldo por linea y los punitorios a la
 *    fecha, calculados con `computeContractDebt` de `packages/shared` (la misma funcion que usa el cobro). Es la entrada de la vista
 *    previa del panel (`allocatePayment`, D48 O-42): trae exactamente lo que `debtToAllocatableInstallments` necesita.
 *  - `GET /installments/:id` -> `InstallmentDetailWithCollectionDto`: el detalle de GM3 mas lo cobrado.
 *
 * Solo lee (nunca bloquea). El agente usa ambas lecturas solo si el dueño activo `agentsCanCollect` en el caso de la deuda (es la
 * pantalla de cobro, G6); en el detalle de la cuota ve igual el estado, pero las imputaciones (cobros, fechas y recibos) vienen
 * vacias sin esa opcion (mismo criterio que `GET /payments`, que le responde 403).
 */

export interface InstallmentDebtActor {
  userId: string;
  role: UserRole;
}

export interface InstallmentDebtService {
  contractDebt(
    ctx: TenancyContext,
    actor: InstallmentDebtActor,
    contractId: string,
    query: ContractDebtQuery,
  ): Promise<ContractDebtDto>;
  installmentDetail(
    ctx: TenancyContext,
    actor: InstallmentDebtActor,
    id: string,
  ): Promise<InstallmentDetailWithCollectionDto>;
}

export interface InstallmentDebtServiceDeps {
  collection: InstallmentsCollectionRepository;
  installments: InstallmentsRepository;
  settings: Pick<ManagementSettingsRepository, "getOrCreate">;
  clock: Clock;
}

/** Cuotas abiertas + sus lineas + la fecha del ultimo cobro, en la forma que consumen `computeContractDebt` y `allocatePayment`. */
export function toAllocatableInstallments(
  installments: readonly OpenInstallmentReadRow[],
  lines: readonly DebtLineRow[],
  lastPaymentDates: ReadonlyMap<string, string>,
): AllocatableInstallment[] {
  return installments.map((installment) => ({
    id: installment.id,
    periodMonth: installment.periodMonth,
    dueDate: installment.dueDate,
    interestFromDate: installment.interestFromDate,
    lateFeeUnpaid: installment.lateFeeUnpaid,
    lastPaymentOn: lastPaymentDates.get(installment.id) ?? null,
    lines: lines
      .filter((line) => line.installmentId === installment.id)
      .map((line) => ({
        id: line.id,
        position: line.position,
        kind: line.kind,
        amount: line.amount,
        paidAmount: line.paidAmount,
      })),
  }));
}

function toInstallmentDebtDto(
  debt: InstallmentDebt,
  row: OpenInstallmentReadRow,
  lines: readonly DebtLineRow[],
  lastPaymentOn: string | null,
): ContractDebtDto["installments"][number] {
  const byId = new Map(lines.map((line) => [line.id, line]));
  return {
    installmentId: debt.installmentId,
    periodMonth: debt.periodMonth,
    dueDate: debt.dueDate,
    status: row.status,
    daysOverdue: debt.daysOverdue,
    interestFromDate: row.interestFromDate,
    lastPaymentOn,
    capitalPending: bigIntToAmount(debt.capitalPending),
    lateFeeUnpaid: bigIntToAmount(debt.lateFeeUnpaid),
    lateFeeAccrued: bigIntToAmount(debt.lateFeeAccrued),
    lateFeeDue: bigIntToAmount(debt.lateFeeDue),
    totalDue: bigIntToAmount(debt.totalDue),
    lines: debt.lines.map((line) => {
      const source = byId.get(line.id);
      return {
        id: line.id,
        position: line.position,
        kind: line.kind,
        description: source?.description ?? "",
        amount: bigIntToAmount(source?.amount ?? 0n),
        paidAmount: bigIntToAmount(source?.paidAmount ?? 0n),
        pendingAmount: bigIntToAmount(line.pendingAmount),
      };
    }),
  };
}

function receiptRef(row: InstallmentAllocationRow): ReceiptRefDto | null {
  if (row.receiptId === null || row.receiptPointOfSale === null || row.receiptNumber === null) {
    return null;
  }
  return {
    id: row.receiptId,
    pointOfSale: row.receiptPointOfSale,
    number: row.receiptNumber,
    label: formatReceiptNumber(row.receiptPointOfSale, row.receiptNumber),
    isVoided: row.receiptVoidedAt !== null,
  };
}

function toAllocationDto(row: InstallmentAllocationRow): InstallmentAllocationDto {
  return {
    paymentId: row.paymentId,
    paymentStatus: row.paymentStatus,
    receivedOn: row.receivedOn,
    kind: row.kind,
    installmentLineId: row.installmentLineId,
    amount: bigIntToAmount(row.amount),
    receipt: receiptRef(row),
  };
}

export function createInstallmentDebtService(
  deps: InstallmentDebtServiceDeps,
): InstallmentDebtService {
  const { collection, installments, settings, clock } = deps;

  async function todayOf(ctx: TenancyContext): Promise<string> {
    const timezone = await collection.findTimezone(ctx);
    if (!timezone) throw notFound();
    return localDay(clock.now(), timezone);
  }

  /** El agente solo entra a la cobranza si el dueño activo `agentsCanCollect` (sin mirar el recurso: mismo 403 para cualquier id). */
  async function mayCollect(actor: InstallmentDebtActor): Promise<boolean> {
    if (actor.role !== "agent") return true;
    return (await settings.getOrCreate()).agentsCanCollect;
  }

  return {
    async contractDebt(ctx, actor, contractId, query) {
      if (!(await mayCollect(actor))) throw forbidden();
      const contract = await collection.findContract(ctx, contractId);
      if (!contract) throw notFound();
      const today = await todayOf(ctx);
      const asOf = query.asOf ?? today;
      if (asOf > today) {
        throw validationError([
          { field: "asOf", message: "La fecha de la deuda no puede ser futura" },
        ]);
      }

      const open = await collection.listOpenInstallments(ctx, contract.id);
      const ids = open.map((row) => row.id);
      const [lines, lastPaymentDates] = await Promise.all([
        collection.listDebtLines(ctx, ids),
        collection.listLastPaymentDates(ctx, ids),
      ]);
      const debt = computeContractDebt(
        toAllocatableInstallments(open, lines, lastPaymentDates),
        contract.lateFeeDailyBp,
        asOf,
      );
      const rows = new Map(open.map((row) => [row.id, row]));
      return {
        contractId: contract.id,
        contractNumber: contract.number,
        currency: contract.currency,
        asOf,
        lateFeeDailyBp: contract.lateFeeDailyBp,
        lateFeeDestination: contract.lateFeeDestination,
        installments: debt.installments.map((item) =>
          toInstallmentDebtDto(
            item,
            rows.get(item.installmentId) as OpenInstallmentReadRow,
            lines.filter((line) => line.installmentId === item.installmentId),
            lastPaymentDates.get(item.installmentId) ?? null,
          ),
        ),
        capitalPending: bigIntToAmount(debt.capitalPending),
        lateFeeDue: bigIntToAmount(debt.lateFeeDue),
        totalDue: bigIntToAmount(debt.totalDue),
      };
    },

    async installmentDetail(ctx, actor, id) {
      const row = await installments.findInstallment(ctx, id);
      if (!row) throw notFound();
      const [lines, today, showAllocations] = await Promise.all([
        installments.listLines(ctx, id),
        todayOf(ctx),
        mayCollect(actor),
      ]);
      const [allocations, lastPaymentDates] = await Promise.all([
        collection.listInstallmentAllocations(ctx, id),
        collection.listLastPaymentDates(ctx, [id]),
      ]);

      // Punitorio devengado hasta hoy sobre el saldo (sin sumar `lateFeeUnpaid`): solo una cuota abierta lo tiene.
      let lateFeeAccrued = 0n;
      if (row.status === "issued" || row.status === "partial") {
        const contract = await collection.findContract(ctx, row.contractId);
        const debtLines = await collection.listDebtLines(ctx, [id]);
        const [open] = toAllocatableInstallments(
          [
            {
              id: row.id,
              periodMonth: row.periodMonth,
              dueDate: row.dueDate,
              status: row.status,
              interestFromDate: row.interestFromDate ?? row.dueDate,
              lateFeeUnpaid: BigInt(row.lateFeeUnpaid),
            },
          ],
          debtLines,
          lastPaymentDates,
        );
        if (contract && open) {
          lateFeeAccrued = computeInstallmentDebt(
            open,
            contract.lateFeeDailyBp,
            today,
          ).lateFeeAccrued;
        }
      }

      return {
        ...toInstallmentDetailDto(row, lines, today),
        allocations: showAllocations ? allocations.map(toAllocationDto) : [],
        lateFeeAsOf: today,
        // Sin imputaciones a la vista (agente sin `agentsCanCollect`), tampoco la fecha del ultimo cobro ni el punitorio devengado:
        // revelarian que hubo cobros y cuanta mora hay.
        lateFeeAccrued: showAllocations ? bigIntToAmount(lateFeeAccrued) : bigIntToAmount(0n),
        lastPaymentOn: showAllocations ? (lastPaymentDates.get(id) ?? null) : null,
      };
    },
  };
}
