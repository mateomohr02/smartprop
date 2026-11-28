import { z } from "zod";
import { InstallmentLineKindSchema } from "../../enums/management/installment.enums.js";
import { PaymentAllocationKindSchema } from "../../enums/management/payment.enums.js";
import { PeriodMonthSchema } from "../common/calendar.js";
import { LocalDaySchema } from "../common/local-day.js";
import { AmountSchema, NonNegativeAmountSchema, bigIntToAmount } from "../money/amount.js";
import type { ContractDebtDto } from "./payment.dto.js";
import type { AllocatableInstallment, AllocatePaymentResult } from "./payment-rules.js";

/**
 * Vista previa de la imputación de un cobro (L17, pantalla G6). **No es un endpoint**: el panel la calcula con
 * `allocatePayment` sobre la deuda de `GET /contracts/:id/debt` y la API vuelve a calcular lo mismo con las
 * mismas funciones al registrar el cobro, así que la vista previa y el cobro real coinciden. Lo que la API
 * guarda (imputaciones y partes) sale de acá; el DTO es la forma serializable del resultado.
 */

/** Pasa la deuda de la API (montos `number`) a las cuotas que consume `allocatePayment`. */
export function debtToAllocatableInstallments(debt: ContractDebtDto): AllocatableInstallment[] {
  return debt.installments.map((installment) => ({
    id: installment.installmentId,
    periodMonth: installment.periodMonth,
    dueDate: installment.dueDate,
    interestFromDate: installment.interestFromDate,
    lateFeeUnpaid: BigInt(installment.lateFeeUnpaid),
    lastPaymentOn: installment.lastPaymentOn,
    lines: installment.lines.map((line) => ({
      id: line.id,
      position: line.position,
      kind: line.kind,
      amount: BigInt(line.amount),
      paidAmount: BigInt(line.paidAmount),
    })),
  }));
}

/** Una imputación de la vista previa (todavía sin `id`: no se guardó). */
export const PaymentPreviewAllocationDtoSchema = z.object({
  installmentId: z.uuid(),
  periodMonth: PeriodMonthSchema,
  installmentLineId: z.uuid().nullable(),
  lineKind: InstallmentLineKindSchema.nullable(),
  kind: PaymentAllocationKindSchema,
  amount: AmountSchema,
});
export type PaymentPreviewAllocationDto = z.infer<typeof PaymentPreviewAllocationDtoSchema>;

/** Cómo queda una cuota después del cobro, en la vista previa. */
export const PaymentPreviewInstallmentDtoSchema = z.object({
  installmentId: z.uuid(),
  periodMonth: PeriodMonthSchema,
  dueDate: LocalDaySchema,
  daysOverdue: z.number().int().min(0),
  capitalPendingBefore: NonNegativeAmountSchema,
  lateFeeAccrued: NonNegativeAmountSchema,
  lateFeeDue: NonNegativeAmountSchema,
  lateFeeAllocated: NonNegativeAmountSchema,
  lateFeeUnpaidAfter: NonNegativeAmountSchema,
  principalAllocated: NonNegativeAmountSchema,
  capitalPendingAfter: NonNegativeAmountSchema,
  paidAmountAfter: NonNegativeAmountSchema,
  statusAfter: z.enum(["issued", "partial", "paid"], "El estado de la cuota no es válido"),
  interestFromDateAfter: LocalDaySchema,
});
export type PaymentPreviewInstallmentDto = z.infer<typeof PaymentPreviewInstallmentDtoSchema>;

export const PaymentPreviewDtoSchema = z
  .object({
    receivedOn: LocalDaySchema,
    amount: AmountSchema,
    principalAmount: NonNegativeAmountSchema,
    lateFeeAmount: NonNegativeAmountSchema,
    /** Deuda total (capital más punitorios) a la fecha del cobro, antes de imputarlo. */
    totalDebtBefore: AmountSchema,
    allocations: z.array(PaymentPreviewAllocationDtoSchema),
    installments: z.array(PaymentPreviewInstallmentDtoSchema),
  })
  .superRefine((v, ctx) => {
    if (v.allocations.reduce((sum, a) => sum + a.amount, 0) !== v.amount) {
      ctx.addIssue({
        code: "custom",
        path: ["allocations"],
        message: "Las imputaciones deben sumar el monto del cobro",
      });
    }
    if (v.principalAmount + v.lateFeeAmount !== v.amount) {
      ctx.addIssue({
        code: "custom",
        path: ["amount"],
        message: "El capital y los punitorios deben sumar el monto del cobro",
      });
    }
  });
export type PaymentPreviewDto = z.infer<typeof PaymentPreviewDtoSchema>;

/** Resultado de `allocatePayment` en la forma serializable de la vista previa (`bigint` → entero seguro). */
export function toPaymentPreviewDto(
  result: AllocatePaymentResult,
  receivedOn: string,
): PaymentPreviewDto {
  return {
    receivedOn,
    amount: bigIntToAmount(result.amount),
    principalAmount: bigIntToAmount(result.principalAmount),
    lateFeeAmount: bigIntToAmount(result.lateFeeAmount),
    totalDebtBefore: bigIntToAmount(result.totalDebtBefore),
    allocations: result.allocations.map((a) => ({
      installmentId: a.installmentId,
      periodMonth: a.periodMonth,
      installmentLineId: a.installmentLineId,
      lineKind: a.lineKind,
      kind: a.kind,
      amount: bigIntToAmount(a.amount),
    })),
    installments: result.installments.map((i) => ({
      installmentId: i.installmentId,
      periodMonth: i.periodMonth,
      dueDate: i.dueDate,
      daysOverdue: i.daysOverdue,
      capitalPendingBefore: bigIntToAmount(i.capitalPendingBefore),
      lateFeeAccrued: bigIntToAmount(i.lateFeeAccrued),
      lateFeeDue: bigIntToAmount(i.lateFeeDue),
      lateFeeAllocated: bigIntToAmount(i.lateFeeAllocated),
      lateFeeUnpaidAfter: bigIntToAmount(i.lateFeeUnpaidAfter),
      principalAllocated: bigIntToAmount(i.principalAllocated),
      capitalPendingAfter: bigIntToAmount(i.capitalPendingAfter),
      paidAmountAfter: bigIntToAmount(i.paidAmountAfter),
      statusAfter: i.statusAfter,
      interestFromDateAfter: i.interestFromDateAfter,
    })),
  };
}
