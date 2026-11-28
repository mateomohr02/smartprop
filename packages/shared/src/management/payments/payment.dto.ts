import { z } from "zod";
import { ManagementCurrencySchema } from "../../enums/management/ledger-currency.enum.js";
import { InstallmentLineKindSchema } from "../../enums/management/installment.enums.js";
import { LateFeeDestinationSchema } from "../../enums/management/lease.enums.js";
import { ReversalReasonCodeSchema } from "../../enums/management/ledger-reversal-reason.enum.js";
import {
  LeasePaymentStatusSchema,
  OwnerShareKindSchema,
  PaymentAllocationKindSchema,
  PaymentMethodSchema,
} from "../../enums/management/payment.enums.js";
import { paginatedSchema } from "../../inventory/paginated.dto.js";
import { PeriodMonthSchema } from "../common/calendar.js";
import { LocalDaySchema } from "../common/local-day.js";
import { InstallmentDetailDtoSchema } from "../installments/installment.dto.js";
import { LeasePropertyRefDtoSchema } from "../leases/lease.dto.js";
import { AmountSchema, NonNegativeAmountSchema, SignedAmountSchema } from "../money/amount.js";
import { PersonRefDtoSchema } from "../people/people.dto.js";
import { PAYMENT_REFERENCE_MAX, PAYMENT_REVERSAL_NOTE_MAX } from "./payment.schema.js";
import { ReceiptPointOfSaleSchema } from "../settings/settings.schema.js";
import { ReceiptNumberSchema } from "./receipt.js";

const UtcInstantSchema = z.iso.datetime("La fecha no es válida (UTC)");

/**
 * DTOs de las cobranzas para el panel (D47). Lista blanca: sin `tenantId`, sin ids de asientos, sin la clave de
 * idempotencia ni el `requestHash`. Los nombres se arman al leer, uniendo `Person` bajo RLS. Todos los montos son
 * enteros en la unidad mínima de la moneda del contrato; ninguno viaja como decimal.
 */

/** Una imputación (`PaymentAllocation`): a una línea de una cuota o a sus punitorios. Append-only. */
export const PaymentAllocationDtoSchema = z
  .object({
    id: z.uuid(),
    installmentId: z.uuid(),
    periodMonth: PeriodMonthSchema,
    /** `null` en un punitorio. */
    installmentLineId: z.uuid().nullable(),
    /** Tipo de la línea imputada (alquiler, expensas...); `null` en un punitorio. */
    lineKind: InstallmentLineKindSchema.nullable(),
    kind: PaymentAllocationKindSchema,
    amount: AmountSchema,
  })
  .superRefine((v, ctx) => {
    const isLateFee = v.kind === "late_fee";
    if (isLateFee !== (v.installmentLineId === null) || isLateFee !== (v.lineKind === null)) {
      ctx.addIssue({
        code: "custom",
        path: ["installmentLineId"],
        message: "Un punitorio no lleva línea y una imputación a línea sí",
      });
    }
  });
export type PaymentAllocationDto = z.infer<typeof PaymentAllocationDtoSchema>;

/**
 * Lo que le corresponde a un propietario de un cobro (`PaymentOwnerShare`). `netAmount = grossAmount +
 * lateFeeAmount − feeAmount`. Una parte `reversal` (L22-07) lleva importes **negativos** o cero; una `collection`,
 * positivos o cero.
 */
export const PaymentOwnerShareDtoSchema = z
  .object({
    id: z.uuid(),
    owner: PersonRefDtoSchema,
    kind: OwnerShareKindSchema,
    grossAmount: SignedAmountSchema,
    lateFeeAmount: SignedAmountSchema,
    feeAmount: SignedAmountSchema,
    netAmount: SignedAmountSchema,
    /** Liquidación que la incluyó, o `null` si todavía no entró a ninguna. */
    settlementId: z.uuid().nullable(),
    voidedAt: UtcInstantSchema.nullable(),
  })
  .superRefine((v, ctx) => {
    if (v.netAmount !== v.grossAmount + v.lateFeeAmount - v.feeAmount) {
      ctx.addIssue({
        code: "custom",
        path: ["netAmount"],
        message: "El neto debe ser el bruto más los punitorios menos los honorarios",
      });
    }
    const signs = [v.grossAmount, v.lateFeeAmount, v.feeAmount];
    const wrongSign = v.kind === "collection" ? signs.some((s) => s < 0) : signs.some((s) => s > 0);
    if (wrongSign) {
      ctx.addIssue({
        code: "custom",
        path: ["kind"],
        message: "El signo de los importes no corresponde al tipo de parte",
      });
    }
  });
export type PaymentOwnerShareDto = z.infer<typeof PaymentOwnerShareDtoSchema>;

/** Recibo resumido dentro de un cobro: su número y si está anulado. */
export const ReceiptRefDtoSchema = z.object({
  id: z.uuid(),
  pointOfSale: ReceiptPointOfSaleSchema,
  number: ReceiptNumberSchema,
  /** `R 0001-00000123`. */
  label: z.string().regex(/^R \d{4}-\d{8,}$/, "El número de recibo no es válido"),
  isVoided: z.boolean(),
});
export type ReceiptRefDto = z.infer<typeof ReceiptRefDtoSchema>;

const LeasePaymentSummaryShape = z.object({
  id: z.uuid(),
  contractId: z.uuid(),
  contractNumber: z.number().int().min(1),
  property: LeasePropertyRefDtoSchema,
  lessee: PersonRefDtoSchema,
  cashAccountId: z.uuid(),
  cashAccountName: z.string(),
  currency: ManagementCurrencySchema,
  amount: AmountSchema,
  /** Parte imputada a líneas de cuotas. */
  principalAmount: NonNegativeAmountSchema,
  /** Parte imputada a punitorios. `principalAmount + lateFeeAmount = amount`. */
  lateFeeAmount: NonNegativeAmountSchema,
  receivedOn: LocalDaySchema,
  method: PaymentMethodSchema,
  reference: z.string().max(PAYMENT_REFERENCE_MAX).nullable(),
  status: LeasePaymentStatusSchema,
  receipt: ReceiptRefDtoSchema.nullable(),
  createdAt: UtcInstantSchema,
});

function checkPaymentTotals(
  v: { amount: number; principalAmount: number; lateFeeAmount: number },
  ctx: z.RefinementCtx,
): void {
  if (v.principalAmount + v.lateFeeAmount !== v.amount) {
    ctx.addIssue({
      code: "custom",
      path: ["amount"],
      message: "El capital y los punitorios deben sumar el monto del cobro",
    });
  }
}

/** Fila de `GET /payments`. */
export const LeasePaymentSummaryDtoSchema =
  LeasePaymentSummaryShape.superRefine(checkPaymentTotals);
export type LeasePaymentSummaryDto = z.infer<typeof LeasePaymentSummaryDtoSchema>;

export const LeasePaymentListDtoSchema = paginatedSchema(LeasePaymentSummaryDtoSchema);
export type LeasePaymentListDto = z.infer<typeof LeasePaymentListDtoSchema>;

/**
 * Cobro completo (`POST /payments` → 201 o 200 en un reintento idéntico, `GET /payments/:id`, reversa):
 * imputaciones, partes por propietario y datos de la reversa. `Σ allocations = amount` (INV-11).
 */
export const LeasePaymentDtoSchema = LeasePaymentSummaryShape.extend({
  /** Destino de los punitorios del contrato: a quién se asignaron. */
  lateFeeDestination: LateFeeDestinationSchema,
  allocations: z.array(PaymentAllocationDtoSchema),
  ownerShares: z.array(PaymentOwnerShareDtoSchema),
  reversedAt: UtcInstantSchema.nullable(),
  reversalReasonCode: ReversalReasonCodeSchema.nullable(),
  /** Nota de la reversa (hasta 140): vive acá, no en el libro ni en `AuditLog`. */
  reversalNote: z.string().max(PAYMENT_REVERSAL_NOTE_MAX).nullable(),
}).superRefine((v, ctx) => {
  checkPaymentTotals(v, ctx);
  const allocated = v.allocations.reduce((sum, a) => sum + a.amount, 0);
  if (allocated !== v.amount) {
    ctx.addIssue({
      code: "custom",
      path: ["allocations"],
      message: "Las imputaciones deben sumar el monto del cobro",
    });
  }
  if ((v.status === "reversed") !== (v.reversedAt !== null)) {
    ctx.addIssue({
      code: "custom",
      path: ["reversedAt"],
      message: "Un cobro revertido lleva la fecha de la reversa y uno vigente no",
    });
  }
  if (v.status === "posted" && (v.reversalReasonCode !== null || v.reversalNote !== null)) {
    ctx.addIssue({
      code: "custom",
      path: ["reversalReasonCode"],
      message: "Un cobro vigente no lleva datos de reversa",
    });
  }
});
export type LeasePaymentDto = z.infer<typeof LeasePaymentDtoSchema>;

/**
 * Recibo (`GET /payments/:id/receipt`). El PDF se pide aparte (`GET /receipts/:id/pdf` → `SignedLinkDto`) y se
 * guarda la primera vez (`hasDocument`). Un recibo de un cobro revertido está anulado (`voidedAt`) y conserva su
 * número (L17-24).
 */
export const ReceiptDtoSchema = z.object({
  id: z.uuid(),
  paymentId: z.uuid(),
  pointOfSale: ReceiptPointOfSaleSchema,
  number: ReceiptNumberSchema,
  label: z.string().regex(/^R \d{4}-\d{8,}$/, "El número de recibo no es válido"),
  issuedOn: LocalDaySchema,
  voidedAt: UtcInstantSchema.nullable(),
  /** `true` si el PDF ya se generó y guardó. */
  hasDocument: z.boolean(),
  contractNumber: z.number().int().min(1),
  property: LeasePropertyRefDtoSchema,
  lessee: PersonRefDtoSchema,
  currency: ManagementCurrencySchema,
  amount: AmountSchema,
  principalAmount: NonNegativeAmountSchema,
  lateFeeAmount: NonNegativeAmountSchema,
  receivedOn: LocalDaySchema,
  method: PaymentMethodSchema,
  reference: z.string().max(PAYMENT_REFERENCE_MAX).nullable(),
  allocations: z.array(PaymentAllocationDtoSchema),
});
export type ReceiptDto = z.infer<typeof ReceiptDtoSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Deuda del contrato
// ---------------------------------------------------------------------------------------------------------------

/**
 * Línea de una cuota en la deuda. `amount` va con signo (un `discount` es negativo) y `paidAmount` es lo ya
 * imputado; `pendingAmount` es lo que falta cobrar **ya neto de descuentos** (un descuento reduce el alquiler).
 * Con estos datos el panel arma la vista previa de un cobro con `allocatePayment` sin pedirle nada a la API.
 */
export const DebtLineDtoSchema = z.object({
  id: z.uuid(),
  position: z.number().int().min(1),
  kind: InstallmentLineKindSchema,
  description: z.string(),
  amount: SignedAmountSchema,
  paidAmount: NonNegativeAmountSchema,
  pendingAmount: NonNegativeAmountSchema,
});
export type DebtLineDto = z.infer<typeof DebtLineDtoSchema>;

/** Una cuota con deuda a la fecha de consulta. */
export const InstallmentDebtDtoSchema = z
  .object({
    installmentId: z.uuid(),
    periodMonth: PeriodMonthSchema,
    dueDate: LocalDaySchema,
    status: z.enum(["issued", "partial"], "El estado de la cuota no es válido"),
    /** 0 si no venció; el día siguiente al vencimiento es 1. */
    daysOverdue: z.number().int().min(0),
    /** Desde qué día corren los punitorios del saldo vigente. */
    interestFromDate: LocalDaySchema,
    /** Fecha del último cobro vigente de la cuota; un cobro nuevo no puede ser anterior. */
    lastPaymentOn: LocalDaySchema.nullable(),
    capitalPending: NonNegativeAmountSchema,
    /** Punitorios de días anteriores todavía impagos (`Installment.lateFeeUnpaid`). */
    lateFeeUnpaid: NonNegativeAmountSchema,
    /** Punitorio devengado desde `interestFromDate` hasta `asOf`. */
    lateFeeAccrued: NonNegativeAmountSchema,
    /** `lateFeeUnpaid + lateFeeAccrued`. */
    lateFeeDue: NonNegativeAmountSchema,
    /** `capitalPending + lateFeeDue`. */
    totalDue: NonNegativeAmountSchema,
    lines: z.array(DebtLineDtoSchema),
  })
  .superRefine((v, ctx) => {
    if (v.lateFeeDue !== v.lateFeeUnpaid + v.lateFeeAccrued) {
      ctx.addIssue({
        code: "custom",
        path: ["lateFeeDue"],
        message: "Los punitorios deben ser los impagos más los devengados",
      });
    }
    if (v.totalDue !== v.capitalPending + v.lateFeeDue) {
      ctx.addIssue({
        code: "custom",
        path: ["totalDue"],
        message: "El total debe ser el capital más los punitorios",
      });
    }
    if (v.lines.reduce((sum, l) => sum + l.pendingAmount, 0) !== v.capitalPending) {
      ctx.addIssue({
        code: "custom",
        path: ["capitalPending"],
        message: "El capital pendiente debe ser la suma de lo pendiente de las líneas",
      });
    }
  });
export type InstallmentDebtDto = z.infer<typeof InstallmentDebtDtoSchema>;

/**
 * `GET /contracts/:id/debt?asOf`: deuda del contrato a una fecha, por cuota (más viejas primero) y en total. Solo
 * las cuotas con algo para cobrar. Alcanza para la vista previa de imputación del panel (L17) y para el reporte de
 * mora. `lateFeeDailyBp` y `lateFeeDestination` son los del contrato.
 */
export const ContractDebtDtoSchema = z
  .object({
    contractId: z.uuid(),
    contractNumber: z.number().int().min(1),
    currency: ManagementCurrencySchema,
    asOf: LocalDaySchema,
    lateFeeDailyBp: z.number().int().min(0),
    lateFeeDestination: LateFeeDestinationSchema,
    installments: z.array(InstallmentDebtDtoSchema),
    capitalPending: NonNegativeAmountSchema,
    lateFeeDue: NonNegativeAmountSchema,
    totalDue: NonNegativeAmountSchema,
  })
  .superRefine((v, ctx) => {
    const capital = v.installments.reduce((sum, i) => sum + i.capitalPending, 0);
    const lateFee = v.installments.reduce((sum, i) => sum + i.lateFeeDue, 0);
    if (capital !== v.capitalPending || lateFee !== v.lateFeeDue) {
      ctx.addIssue({
        code: "custom",
        path: ["installments"],
        message: "Los totales deben ser la suma de las cuotas",
      });
    }
    if (v.totalDue !== v.capitalPending + v.lateFeeDue) {
      ctx.addIssue({
        code: "custom",
        path: ["totalDue"],
        message: "El total debe ser el capital más los punitorios",
      });
    }
  });
export type ContractDebtDto = z.infer<typeof ContractDebtDtoSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Detalle de la cuota con sus cobros (expand de InstallmentDetailDto)
// ---------------------------------------------------------------------------------------------------------------

/** Una imputación vista desde la cuota: de qué cobro es, cuándo y cuánto. */
export const InstallmentAllocationDtoSchema = z.object({
  paymentId: z.uuid(),
  paymentStatus: LeasePaymentStatusSchema,
  receivedOn: LocalDaySchema,
  kind: PaymentAllocationKindSchema,
  installmentLineId: z.uuid().nullable(),
  amount: AmountSchema,
  receipt: ReceiptRefDtoSchema.nullable(),
});
export type InstallmentAllocationDto = z.infer<typeof InstallmentAllocationDtoSchema>;

/**
 * Lo que GM4 suma a `GET /installments/:id` (*expand*: campos nuevos, el detalle de GM3 no cambia): los cobros
 * imputados y los punitorios estimados a `lateFeeAsOf`. Una cuota sin cobros devuelve `allocations` vacío.
 */
export const InstallmentCollectionDtoSchema = z.object({
  allocations: z.array(InstallmentAllocationDtoSchema),
  /** Fecha de la estimación (hoy en el tenant). */
  lateFeeAsOf: LocalDaySchema,
  /** Punitorio devengado desde `interestFromDate` hasta `lateFeeAsOf` (sin sumar `lateFeeUnpaid`). */
  lateFeeAccrued: NonNegativeAmountSchema,
  lastPaymentOn: LocalDaySchema.nullable(),
});
export type InstallmentCollectionDto = z.infer<typeof InstallmentCollectionDtoSchema>;

/** Detalle de la cuota de GM3 más los datos de cobranza de GM4: la respuesta de `GET /installments/:id` desde GM4. */
export const InstallmentDetailWithCollectionDtoSchema = z.intersection(
  InstallmentDetailDtoSchema,
  InstallmentCollectionDtoSchema,
);
export type InstallmentDetailWithCollectionDto = z.infer<
  typeof InstallmentDetailWithCollectionDtoSchema
>;
